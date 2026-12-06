import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BriefcaseBusiness, Eye, FileText, MapPin, Plus, Search, Upload, UserRound, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { FancySelect } from '../components/FancySelect';
import { useApp } from '../store/AppContext';
import type { Requirement } from '../types';
import { apiEnabled, apiRequest, apiUpload } from '../utils/api';

const storeKey = 'bdcrm-candidate-applications-v1';
type Candidate = { id: string; fullName: string; email?: string; phone?: string; designation?: string; skills?: string[]; experienceYears?: number; location?: string; source?: string; notes?: string | null; resumeFileName?: string };
type Cycle = { id: string; requirementId: string; candidate: Candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history: Array<{ stage: string; status: string; feedback?: string; interviewAt?: string; interviewerId?: string; changedAt: string }> };
type Draft = { fullName: string; designation: string; email: string; phone: string; skills: string; experienceYears: string; location: string; source: string; notes: string };
const emptyDraft: Draft = { fullName: '', designation: '', email: '', phone: '', skills: '', experienceYears: '', location: '', source: 'Referral', notes: '' };

function readRows(): Cycle[] { try { return JSON.parse(localStorage.getItem(storeKey) || '[]') as Cycle[]; } catch { return []; } }
function openResumeDb(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open('bdcrm-candidate-resumes-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('resumes'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
async function saveDemoResume(candidateId: string, file: File) { const db = await openResumeDb(); await new Promise<void>((resolve, reject) => { const request = db.transaction('resumes', 'readwrite').objectStore('resumes').put(file, candidateId); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); }); db.close(); }

export default function CandidateDirectoryTab({ requirements, selectedRequirementId, onSelectRequirement, onViewPipeline }: { requirements: Requirement[]; selectedRequirementId: string; onSelectRequirement: (id: string) => void; onViewPipeline: (candidateId: string) => void }) {
  const { canEdit, notify } = useApp();
  const [rows, setRows] = useState<Cycle[]>([]);
  const [profiles, setProfiles] = useState<Candidate[]>([]);
  const [search, setSearch] = useState('');
  const [experienceFilter, setExperienceFilter] = useState('any');
  const [locationFilter, setLocationFilter] = useState('any');
  const [jobFilter, setJobFilter] = useState('any');
  const [skillFilter, setSkillFilter] = useState('any');
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [resume, setResume] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    if (apiEnabled) {
      const [people, applications] = await Promise.all([apiRequest<Candidate[]>('/api/candidates'), ...requirements.map(requirement => apiRequest<Cycle[]>(`/api/requirements/${requirement.id}/candidates`).catch(() => [] as Cycle[]))]);
      setProfiles(people);
      setRows(applications.flat());
    } else {
      const all = readRows();
      setRows(all);
      setProfiles([...new Map(all.map(row => row.candidate).map(candidate => [candidate.id, candidate])).values()].sort((a, b) => a.fullName.localeCompare(b.fullName)));
    }
  }

  useEffect(() => { void load().catch(error => notify(error instanceof Error ? error.message : 'Candidate profiles could not be loaded.', 'error')); }, [requirements, notify]);

  const locations = useMemo(() => [...new Set(profiles.map(person => person.location).filter((value): value is string => Boolean(value)))].sort(), [profiles]);
  const jobs = useMemo(() => [...new Set(profiles.map(person => person.designation).filter((value): value is string => Boolean(value)))].sort(), [profiles]);
  const skills = useMemo(() => [...new Set(profiles.flatMap(person => person.skills || []))].sort(), [profiles]);
  const filtered = useMemo(() => profiles.filter(person => {
    const term = search.trim().toLowerCase();
    const textMatch = !term || `${person.fullName} ${person.designation || ''} ${person.location || ''} ${(person.skills || []).join(' ')} ${person.email || ''}`.toLowerCase().includes(term);
    const experience = person.experienceYears;
    const experienceMatch = experienceFilter === 'any' || experience != null && (experienceFilter === '0-2' ? experience <= 2 : experienceFilter === '3-5' ? experience >= 3 && experience <= 5 : experienceFilter === '6-8' ? experience >= 6 && experience <= 8 : experience >= 9);
    return textMatch && experienceMatch && (locationFilter === 'any' || person.location === locationFilter) && (jobFilter === 'any' || person.designation === jobFilter) && (skillFilter === 'any' || (person.skills || []).includes(skillFilter));
  }), [profiles, search, experienceFilter, locationFilter, jobFilter, skillFilter]);

  function chooseResume(file?: File) {
    if (!file) { setResume(null); return; }
    if (!file.name.toLowerCase().endsWith('.pdf') || (file.type && file.type !== 'application/pdf')) { setResume(null); notify('Choose a PDF file for the resume.', 'error'); return; }
    if (file.size > 5 * 1024 * 1024) { setResume(null); notify('Resume files must be 5 MB or smaller.', 'error'); return; }
    setResume(file);
  }

  async function addCandidate(event: FormEvent) {
    event.preventDefault();
    if (!selectedRequirementId) { notify('Choose a staffing requirement first.', 'error'); return; }
    if (!draft.fullName.trim()) return;
    setBusy(true);
    try {
      const payload = { fullName: draft.fullName.trim(), designation: draft.designation.trim(), email: draft.email || null, phone: draft.phone || null, skills: draft.skills.split(',').map(value => value.trim()).filter(Boolean), experienceYears: draft.experienceYears ? Number(draft.experienceYears) : null, location: draft.location || null, source: draft.source || null, notes: draft.notes || null, stage: 'Added', status: 'In Process' };
      let added: Cycle;
      if (apiEnabled) {
        const result = await apiRequest<{ id: string; candidate: Candidate; cycle: number; stage: string; status: string }>(`/api/requirements/${selectedRequirementId}/candidates`, { method: 'POST', body: JSON.stringify(payload) });
        if (resume) { const data = new FormData(); data.append('file', resume); await apiUpload(`/api/requirements/${selectedRequirementId}/candidates/${result.id}/resume`, data); }
        added = { ...result, requirementId: selectedRequirementId, selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: new Date().toISOString() }] };
      } else {
        const candidate: Candidate = { id: `candidate-${Date.now()}`, ...payload, skills: payload.skills, experienceYears: payload.experienceYears ?? undefined, email: payload.email || undefined, phone: payload.phone || undefined, designation: payload.designation || undefined, location: payload.location || undefined, source: payload.source || undefined, resumeFileName: resume?.name };
        if (resume) await saveDemoResume(candidate.id, resume);
        const previous = rows.filter(row => row.requirementId === selectedRequirementId && row.candidate.email?.toLowerCase() === candidate.email?.toLowerCase() && candidate.email).sort((a, b) => b.cycle - a.cycle)[0];
        if (previous && (previous.selectionLocked || !['Rejected', 'Withdrawn'].includes(previous.status))) throw new Error('This candidate already has an active cycle for this requirement.');
        added = { id: `cycle-${Date.now()}`, requirementId: selectedRequirementId, candidate, cycle: (previous?.cycle || 0) + 1, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: new Date().toISOString() }] };
        const all = readRows(); all.unshift(added); localStorage.setItem(storeKey, JSON.stringify(all));
      }
      setRows(current => [added, ...current]);
      setProfiles(current => [added.candidate, ...current.filter(person => person.id !== added.candidate.id)]);
      setDraft(emptyDraft); setResume(null); setFormOpen(false);
      notify(`${added.candidate.fullName} added to the candidate database and pipeline.`);
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate could not be saved.', 'error'); }
    finally { setBusy(false); }
  }

  const clearFilters = () => { setSearch(''); setExperienceFilter('any'); setLocationFilter('any'); setJobFilter('any'); setSkillFilter('any'); };

  return <div className="space-y-4">
    <section className="card flex flex-wrap items-center justify-between gap-3 p-4"><div><div className="import-eyebrow">CANDIDATE DIRECTORY</div><h3 className="text-lg font-bold text-slate-900">Candidate profiles</h3><p className="text-sm text-slate-500">Search the candidate pool and filter by experience, location, role, or skill.</p></div>{canEdit && <button type="button" className="btn inline-flex items-center gap-2" onClick={() => setFormOpen(open => !open)}>{formOpen ? <X size={16}/> : <Plus size={16}/>} {formOpen ? 'Close form' : 'Add Candidate'}</button>}</section>

    {formOpen && <section className="card border-pink-200 p-5"><div className="mb-4 flex items-start justify-between gap-3"><div><div className="import-eyebrow">NEW CANDIDATE</div><h3 className="font-semibold text-slate-900">Candidate details</h3><p className="text-sm text-slate-500">This profile will be added to the selected staffing requirement and start at Added.</p></div><label className="w-full max-w-sm text-sm text-slate-600">Add to requirement<FancySelect className="input mt-1 w-full" value={selectedRequirementId} onChange={event => onSelectRequirement(event.target.value)}><option value="">Choose requirement</option>{requirements.map(requirement => <option key={requirement.id} value={requirement.id}>{requirement.roleTitle} · {requirement.account} · {requirement.reqCode}</option>)}</FancySelect></label></div>
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={addCandidate}>
        <Field label="Candidate name" required value={draft.fullName} onChange={value => setDraft({ ...draft, fullName: value })}/><Field label="Current job / designation" value={draft.designation} onChange={value => setDraft({ ...draft, designation: value })}/><Field label="Experience (years)" type="number" min="0" step="0.5" value={draft.experienceYears} onChange={value => setDraft({ ...draft, experienceYears: value })}/>
        <Field label="Email" type="email" value={draft.email} onChange={value => setDraft({ ...draft, email: value })}/><Field label="Phone" value={draft.phone} onChange={value => setDraft({ ...draft, phone: value })}/><Field label="Location" value={draft.location} onChange={value => setDraft({ ...draft, location: value })}/>
        <Field label="Skills (comma separated)" value={draft.skills} onChange={value => setDraft({ ...draft, skills: value })}/><Field label="Source" value={draft.source} onChange={value => setDraft({ ...draft, source: value })}/><Field label="Notes" value={draft.notes} onChange={value => setDraft({ ...draft, notes: value })}/>
        <label className="block text-sm font-medium text-slate-700 sm:col-span-2 lg:col-span-3">Resume <span className="font-normal text-slate-500">(PDF, max 5 MB)</span><span className={`candidate-resume-picker mt-1 ${resume ? 'has-file' : ''}`}><span className="candidate-resume-icon"><Upload size={18}/></span><span className="candidate-resume-copy"><b>{resume ? resume.name : 'Choose a resume PDF'}</b><small>{resume ? 'Ready to upload with this candidate' : 'Select a file from your device'}</small></span><span className="candidate-resume-browse">{resume ? 'Change file' : 'Browse files'}</span><input aria-label="Upload candidate resume PDF" type="file" accept="application/pdf,.pdf" onChange={event => chooseResume(event.target.files?.[0])}/></span></label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3"><button className="btn" disabled={busy || requirements.length === 0}>{busy ? 'Saving candidate…' : 'Save candidate'}</button><button className="btn btn-secondary" type="button" onClick={() => { setFormOpen(false); setDraft(emptyDraft); setResume(null); }}>Cancel</button></div>
      </form>
      {requirements.length === 0 && <p className="mt-3 text-sm text-amber-700">Create a staffing requirement before adding candidates.</p>}
    </section>}

    <section className="card space-y-3 p-4"><div className="grid gap-2 lg:grid-cols-[minmax(220px,1.7fr)_repeat(4,minmax(135px,1fr))]"><label className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input w-full pl-9" placeholder="Search name, location, job, or skill" value={search} onChange={event => setSearch(event.target.value)}/></label><FancySelect className="input" aria-label="Filter by experience" value={experienceFilter} onChange={event => setExperienceFilter(event.target.value)}><option value="any">Any experience</option><option value="0-2">0–2 years</option><option value="3-5">3–5 years</option><option value="6-8">6–8 years</option><option value="9+">9+ years</option></FancySelect><FancySelect className="input" aria-label="Filter by location" value={locationFilter} onChange={event => setLocationFilter(event.target.value)}><option value="any">Any location</option>{locations.map(value => <option key={value}>{value}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter by job" value={jobFilter} onChange={event => setJobFilter(event.target.value)}><option value="any">Any job</option>{jobs.map(value => <option key={value}>{value}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter by skill" value={skillFilter} onChange={event => setSkillFilter(event.target.value)}><option value="any">Any skill</option>{skills.map(value => <option key={value}>{value}</option>)}</FancySelect></div><div className="flex items-center justify-between text-xs text-slate-500"><span>{filtered.length} {filtered.length === 1 ? 'candidate' : 'candidates'} shown</span><button type="button" className="font-semibold text-pink-700 hover:underline" onClick={clearFilters}>Clear filters</button></div></section>

    {filtered.length ? <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{filtered.map(candidate => {
      const history = rows.filter(row => row.candidate.id === candidate.id).sort((a, b) => b.cycle - a.cycle);
      return <article key={candidate.id} className="card candidate-directory-card flex flex-col p-4"><div className="flex items-start justify-between gap-2"><div><h4 className="font-bold text-slate-900">{candidate.fullName}</h4><p className="mt-1 text-sm text-slate-600">{candidate.designation || 'Role not listed'}</p></div><span className="rounded-lg bg-pink-50 p-2 text-pink-600"><UserRound size={16}/></span></div><div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-slate-50 p-2"><span className="text-slate-500">Experience</span><b className="mt-1 block">{candidate.experienceYears == null ? 'Not listed' : `${candidate.experienceYears} years`}</b></div><div className="rounded-lg bg-slate-50 p-2"><span className="text-slate-500">Location</span><b className="mt-1 block"><MapPin size={12} className="mr-1 inline"/>{candidate.location || 'Not listed'}</b></div></div><p className="mt-3 text-xs text-slate-600">Skills: {(candidate.skills || []).join(', ') || 'Not listed'}</p><p className="mt-1 text-xs text-slate-500">{candidate.email || 'No email'}{candidate.phone ? ` · ${candidate.phone}` : ''}</p>{candidate.resumeFileName && <p className="mt-2 text-xs text-slate-500"><FileText size={12} className="mr-1 inline"/>{candidate.resumeFileName}</p>}<div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><span className="text-xs text-slate-500">{history.length} {history.length === 1 ? 'cycle' : 'cycles'}</span><div className="flex flex-wrap gap-2"><Link className="btn btn-secondary" to={`/candidates/${encodeURIComponent(candidate.id)}`}><Eye size={14}/>View details</Link><button type="button" className="btn btn-secondary" onClick={() => onViewPipeline(candidate.id)}>View pipeline</button></div></div></article>;
    })}</section> : <section className="card border-dashed p-8 text-center"><BriefcaseBusiness className="mx-auto text-slate-400" size={27}/><h3 className="mt-3 font-semibold text-slate-900">No matching candidates</h3><p className="mt-1 text-sm text-slate-500">Adjust the filters or add a candidate profile to the selected staffing requirement.</p></section>}
  </div>;
}

function Field({ label, value, onChange, type = 'text', required = false, min, step }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean; min?: string; step?: string }) {
  return <label className="block text-sm text-slate-600">{label}<input className="input mt-1 w-full" type={type} value={value} required={required} min={min} step={step} onChange={event => onChange(event.target.value)}/></label>;
}
