import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, BriefcaseBusiness, CheckCircle2, Eye, FileText, MapPin, Search, Sparkles, UserRound, WandSparkles, X } from 'lucide-react';
import type { Requirement } from '../types';
import { apiBlob, apiEnabled, apiRequest } from '../utils/api';
import { useApp } from '../store/AppContext';
import { FancySelect } from '../components/FancySelect';

const storeKey = 'bdcrm-candidate-applications-v1';
type Candidate = { id: string; fullName: string; email?: string; phone?: string; designation?: string; skills?: string[]; experienceYears?: number; location?: string; source?: string; resumeFileName?: string; resumeDataUrl?: string };
type Cycle = { id: string; requirementId: string; candidate: Candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history?: Array<{ stage: string; status: string; changedAt: string }> };
type AIResult = { candidateId: string; score: number; matchedSkills: string[]; missingSkills: string[]; experienceFit: string; locationFit: string; explanation: string; recommendation: string };
type Match = { candidate: Candidate; score: number; matchedSkills: string[]; missingSkills: string[]; experienceFit: string; locationFit: string; explanation: string; recommendation: string; current?: Cycle };

function terms(value: string) { return value.split(/[,;|/]+/).map(item => item.trim().toLowerCase()).filter(Boolean); }
function openResumeDb(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open('bdcrm-candidate-resumes-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('resumes'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
async function getDemoResume(candidateId: string): Promise<Blob | undefined> { const db = await openResumeDb(); const blob = await new Promise<Blob | undefined>((resolve, reject) => { const request = db.transaction('resumes', 'readonly').objectStore('resumes').get(candidateId); request.onsuccess = () => resolve(request.result as Blob | undefined); request.onerror = () => reject(request.error); }); db.close(); return blob; }
function rateMatch(candidate: Candidate, requirement: Requirement, cycles: Cycle[]): Match {
  const required = terms(requirement.keySkills || '');
  const candidateTerms = [...(candidate.skills || []), candidate.designation || ''].map(item => item.toLowerCase());
  const matchedSkills = required.filter(skill => candidateTerms.some(item => item.includes(skill) || skill.includes(item)));
  const missingSkills = required.filter(skill => !matchedSkills.includes(skill));
  const role = (requirement.roleTitle || '').toLowerCase().split(/\s+/).filter(word => word.length > 2);
  const roleFit = role.length && candidateTerms.some(item => role.some(word => item.includes(word)));
  const location = (requirement.workLocation || '').toLowerCase();
  const locationFit = Boolean(location && candidate.location && (location.includes(candidate.location.toLowerCase()) || candidate.location.toLowerCase().includes(location)));
  const experienceValues = (requirement.experienceRange || '').match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
  const experienceFit = candidate.experienceYears == null || !experienceValues.length ? 'unknown' : candidate.experienceYears >= Math.min(...experienceValues) && candidate.experienceYears <= Math.max(...experienceValues) ? 'match' : 'partial';
  const skillScore = required.length ? matchedSkills.length / required.length * 70 : 0;
  const score = Math.round(Math.min(100, skillScore + (roleFit ? 15 : 0) + (locationFit ? 10 : 0) + (experienceFit === 'match' ? 5 : 0)));
  const attempts = cycles.filter(cycle => cycle.requirementId === requirement.id && cycle.candidate.id === candidate.id).sort((a, b) => b.cycle - a.cycle);
  return { candidate, score, matchedSkills, missingSkills, current: attempts[0], experienceFit, locationFit: locationFit ? 'match' : location ? 'partial' : 'unknown', explanation: `${matchedSkills.length} of ${required.length || 0} listed skills match${roleFit ? '; role is relevant' : ''}${locationFit ? '; location matches' : ''}.`, recommendation: missingSkills.length ? `Review missing skills: ${missingSkills.join(', ')}.` : 'Review the profile and confirm interview availability.' };
}

function demoProfiles(requirement: Requirement): Candidate[] {
  const normalized = (requirement.keySkills || '').split(/[,;|/]+/).map(skill => skill.trim()).filter(Boolean);
  const mainSkills = normalized.length ? normalized : ['Python', 'SQL', 'Cloud'];
  return [
    { id: `demo-${requirement.id}-1`, fullName: 'Aarav Nair', email: 'aarav.nair.demo@example.com', designation: requirement.roleTitle, skills: mainSkills.slice(0, 3), experienceYears: Number((requirement.experienceRange || '5').match(/\d+(?:\.\d+)?/)?.[0] || 5), location: requirement.workLocation || 'Bengaluru', source: 'Demo sample · Referral' },
    { id: `demo-${requirement.id}-2`, fullName: 'Isha Menon', email: 'isha.menon.demo@example.com', designation: `Associate ${requirement.roleTitle}`, skills: [...mainSkills.slice(0, 2), 'Communication'], experienceYears: 3, location: requirement.workLocation || 'Hyderabad', source: 'Demo sample · Referral' },
    { id: `demo-${requirement.id}-3`, fullName: 'Kabir Rao', email: 'kabir.rao.demo@example.com', designation: 'Software Engineer', skills: ['Java', 'Spring Boot', 'SQL'], experienceYears: 4, location: 'Chennai', source: 'Demo sample · Referral' },
    { id: `demo-${requirement.id}-4`, fullName: 'Zoya Merchant', email: 'zoya.merchant.demo@example.com', designation: `Senior ${requirement.roleTitle}`, skills: [...mainSkills, 'AWS'], experienceYears: 9, location: requirement.workLocation || 'Mumbai', source: 'Demo sample · Referral' },
  ];
}

export default function CandidateMatching({ requirement, canEdit, onAdd }: { requirement: Requirement; canEdit: boolean; onAdd: (candidate: Candidate) => Promise<void> }) {
  const { notify } = useApp();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [aiResults, setAIResults] = useState<Record<string, AIResult>>({});
  const [analysisLabel, setAnalysisLabel] = useState('Demo match guide · profile data is compared transparently');
  const [search, setSearch] = useState('');
  const [experienceFilter, setExperienceFilter] = useState('any');
  const [locationFilter, setLocationFilter] = useState('any');
  const [jobFilter, setJobFilter] = useState('any');
  const [skillFilter, setSkillFilter] = useState('any');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [addingSamples, setAddingSamples] = useState(false);
  const [detailCandidate, setDetailCandidate] = useState<Candidate | null>(null);
  const [openingResume, setOpeningResume] = useState(false);
  const [showRequirementDetails, setShowRequirementDetails] = useState(false);

  async function load() {
    setLoading(true);
    try {
      if (apiEnabled) {
        const [people, applications] = await Promise.all([
          apiRequest<Candidate[]>('/api/candidates'),
          apiRequest<Cycle[]>(`/api/requirements/${requirement.id}/candidates`),
        ]);
        setCandidates(people); setCycles(applications);
        try {
          const result = await apiRequest<{ provider: string; model: string; matches: AIResult[] }>(`/api/requirements/${requirement.id}/candidate-matches`, { method: 'POST', body: JSON.stringify({}) });
          setAIResults(Object.fromEntries(result.matches.map(match => [match.candidateId, match])));
          setAnalysisLabel(`AI-assisted analysis · ${result.model}`);
        } catch {
          setAIResults({});
          setAnalysisLabel('AI service not configured · showing transparent demo match scores');
        }
      } else {
        let all = JSON.parse(localStorage.getItem(storeKey) || '[]') as Cycle[];
        if (all.length === 0) {
          const now = new Date().toISOString();
          all = demoProfiles(requirement).map(candidate => ({ id: `demo-cycle-${requirement.id}-${candidate.id}`, requirementId: requirement.id, candidate, cycle: 1, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: now }] }));
          localStorage.setItem(storeKey, JSON.stringify(all));
        }
        const profiles = [...new Map(all.map(row => row.candidate).map(candidate => [candidate.id, candidate])).values()];
        setCandidates(profiles); setCycles(all);
        setAIResults({});
        setAnalysisLabel('Demo match guide · profile data is compared transparently');
      }
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate matches could not be loaded.', 'error'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [requirement.id]);

  const matchLocations = useMemo(() => [...new Set(candidates.map(candidate => candidate.location).filter((value): value is string => Boolean(value)))].sort(), [candidates]);
  const matchJobs = useMemo(() => [...new Set(candidates.map(candidate => candidate.designation).filter((value): value is string => Boolean(value)))].sort(), [candidates]);
  const matchSkills = useMemo(() => [...new Set(candidates.flatMap(candidate => candidate.skills || []))].sort(), [candidates]);
  const matches = useMemo(() => candidates
    .filter(candidate => {
      const textMatch = `${candidate.fullName} ${candidate.designation || ''} ${(candidate.skills || []).join(' ')} ${candidate.location || ''}`.toLowerCase().includes(search.trim().toLowerCase());
      const years = candidate.experienceYears;
      const experienceMatch = experienceFilter === 'any' || years != null && (experienceFilter === '0-2' ? years <= 2 : experienceFilter === '3-5' ? years >= 3 && years <= 5 : experienceFilter === '6-8' ? years >= 6 && years <= 8 : years >= 9);
      return textMatch && experienceMatch && (locationFilter === 'any' || candidate.location === locationFilter) && (jobFilter === 'any' || candidate.designation === jobFilter) && (skillFilter === 'any' || (candidate.skills || []).includes(skillFilter));
    })
    .map(candidate => {
      const fallback = rateMatch(candidate, requirement, cycles);
      const ai = aiResults[candidate.id];
      return ai ? { ...fallback, ...ai, candidate, current: fallback.current } : fallback;
    })
    .sort((a, b) => b.score - a.score || a.candidate.fullName.localeCompare(b.candidate.fullName)), [candidates, cycles, requirement, search, experienceFilter, locationFilter, jobFilter, skillFilter, aiResults]);

  function clearFilters() { setSearch(''); setExperienceFilter('any'); setLocationFilter('any'); setJobFilter('any'); setSkillFilter('any'); }

  async function viewResume(candidate: Candidate) {
    if (!candidate.resumeFileName) { notify('No CV has been uploaded for this candidate.', 'error'); return; }
    const viewer = window.open('', '_blank');
    if (!viewer) { notify('Allow pop-ups to view the candidate CV.', 'error'); return; }
    setOpeningResume(true);
    try {
      let resume: Blob | undefined;
      if (apiEnabled) {
        const application = cycles.filter(row => row.candidate.id === candidate.id).sort((a, b) => b.cycle - a.cycle)[0];
        if (!application) throw new Error('Add this candidate to the selected requirement before viewing the CV.');
        resume = await apiBlob(`/api/requirements/${encodeURIComponent(requirement.id)}/candidates/${encodeURIComponent(application.id)}/resume`);
      } else {
        resume = await getDemoResume(candidate.id);
        if (!resume && candidate.resumeDataUrl) { const response = await fetch(candidate.resumeDataUrl); resume = await response.blob(); }
      }
      if (!resume) throw new Error('The uploaded CV could not be found.');
      const url = URL.createObjectURL(resume);
      viewer.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      viewer.close();
      notify(error instanceof Error ? error.message : 'The candidate CV could not be opened.', 'error');
    } finally { setOpeningResume(false); }
  }

  async function add(candidate: Candidate) {
    setBusyId(candidate.id);
    try { await onAdd(candidate); await load(); }
    catch (error) { notify(error instanceof Error ? error.message : 'Candidate could not be added to this requirement.', 'error'); }
    finally { setBusyId(''); }
  }

  async function loadDemoProfiles() {
    setAddingSamples(true);
    try {
      const samples = demoProfiles(requirement);
      if (apiEnabled) {
        const current = await apiRequest<Cycle[]>(`/api/requirements/${requirement.id}/candidates`);
        const known = await apiRequest<Candidate[]>('/api/candidates');
        let added = 0;
        for (const sample of samples) {
          const existing = known.find(candidate => candidate.email?.toLowerCase() === sample.email?.toLowerCase());
          if (current.some(row => row.candidate.id === existing?.id)) continue;
          await apiRequest(`/api/requirements/${requirement.id}/candidates`, { method: 'POST', body: JSON.stringify(existing ? { candidateId: existing.id, stage: 'Added', status: 'In Process' } : { ...sample, stage: 'Added', status: 'In Process' }) });
          added++;
        }
        notify(added ? `${added} demo candidate profiles added to this requirement.` : 'Demo profiles are already added to this requirement.');
      } else {
        const all = JSON.parse(localStorage.getItem(storeKey) || '[]') as Cycle[];
        const current = all.filter(row => row.requirementId === requirement.id);
        let added = 0;
        for (const sample of samples) {
          if (current.some(row => row.candidate.id === sample.id)) continue;
          const cycle: Cycle = { id: `demo-cycle-${requirement.id}-${sample.id}`, requirementId: requirement.id, candidate: sample, cycle: 1, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: new Date().toISOString() }] };
          all.unshift(cycle); added++;
        }
        localStorage.setItem(storeKey, JSON.stringify(all));
        notify(added ? `${added} demo candidate profiles added to this requirement.` : 'Demo profiles are already added to this requirement.');
      }
      await load();
    } catch (error) { notify(error instanceof Error ? error.message : 'Demo profiles could not be added.', 'error'); }
    finally { setAddingSamples(false); }
  }

  return <section className="card space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="import-eyebrow">CANDIDATE MATCHING</div><h3 className="text-lg font-bold">Match profiles to {requirement.roleTitle}</h3><p className="mt-1 max-w-3xl text-sm text-slate-500">The matcher checks candidate skills, role, experience, and location against the selected client requirement. A person reviews every suggested match before progressing them.</p></div>
      <div className="rounded-xl bg-pink-50 px-4 py-2 text-sm text-pink-900"><b>{requirement.account}</b><small className="block">{requirement.reqCode}</small></div>
    </div>
    <div className="rounded-xl border border-pink-100 bg-pink-50/60 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-[#0f1b3d]"><Sparkles size={16} className="text-pink-600"/>Requirement profile</div><div className="mt-3 grid gap-3 text-sm sm:grid-cols-3"><div><small className="block text-slate-500">Skills needed</small><b>{requirement.keySkills || 'Not listed'}</b></div><div><small className="block text-slate-500">Location</small><b>{requirement.workLocation || 'Not listed'}</b></div><div><small className="block text-slate-500">Experience</small><b>{requirement.experienceRange || 'Not listed'}</b></div></div></div>
    <div className="grid gap-2 lg:grid-cols-[minmax(220px,1.7fr)_repeat(4,minmax(135px,1fr))]"><label className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input w-full pl-9" placeholder="Search name, role, skill, or location" value={search} onChange={event => setSearch(event.target.value)}/></label><FancySelect className="input" aria-label="Filter matching candidates by experience" value={experienceFilter} onChange={event => setExperienceFilter(event.target.value)}><option value="any">Any experience</option><option value="0-2">0–2 years</option><option value="3-5">3–5 years</option><option value="6-8">6–8 years</option><option value="9+">9+ years</option></FancySelect><FancySelect className="input" aria-label="Filter matching candidates by location" value={locationFilter} onChange={event => setLocationFilter(event.target.value)}><option value="any">Any location</option>{matchLocations.map(value => <option key={value}>{value}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter matching candidates by job" value={jobFilter} onChange={event => setJobFilter(event.target.value)}><option value="any">Any job</option>{matchJobs.map(value => <option key={value}>{value}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter matching candidates by skill" value={skillFilter} onChange={event => setSkillFilter(event.target.value)}><option value="any">Any skill</option>{matchSkills.map(value => <option key={value}>{value}</option>)}</FancySelect></div><div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500"><span>{matches.length} matching {matches.length === 1 ? 'candidate' : 'candidates'} shown</span><div className="flex items-center gap-4"><button type="button" className="font-semibold text-pink-700 hover:underline" onClick={clearFilters}>Clear filters</button>{canEdit && <button type="button" className="btn btn-secondary inline-flex items-center gap-2" disabled={addingSamples} onClick={() => void loadDemoProfiles()}><WandSparkles size={15}/>{addingSamples ? 'Adding sample profiles…' : 'Add demo match profiles'}</button>}</div></div>
    <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"><Sparkles size={14} className={analysisLabel.startsWith('AI-assisted') ? 'text-pink-600' : 'text-slate-400'}/><span>{analysisLabel}</span></div>
    {loading ? <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">Checking saved candidate profiles…</p> : matches.length ? <div className="space-y-3">{matches.map(match => {
      const { candidate, score, matchedSkills, missingSkills, current, experienceFit, locationFit, explanation, recommendation } = match;
      const canReenter = current && !current.selectionLocked && ['Rejected', 'Withdrawn'].includes(current.status);
      const alreadyActive = current && !canReenter;
      return <article key={candidate.id} className="rounded-xl border border-slate-200 p-4 transition hover:-translate-y-0.5 hover:border-pink-200 hover:shadow-md">
        <div className="grid items-center gap-3 md:grid-cols-[minmax(0,1fr)_150px_minmax(0,1fr)]">
          <div className="min-w-0 rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><div><h4 className="font-bold text-slate-900">{candidate.fullName}</h4><p className="mt-1 text-sm text-slate-600">{candidate.designation || 'Role not listed'}{candidate.experienceYears != null ? ` · ${candidate.experienceYears} years` : ''}</p><button type="button" className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-pink-300 bg-pink-50 px-3 py-2 text-xs font-semibold text-pink-700 shadow-sm transition hover:-translate-y-0.5 hover:border-pink-500 hover:bg-pink-600 hover:text-white hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400 focus-visible:ring-offset-2" onClick={() => setDetailCandidate(candidate)}><Eye size={14}/>View candidate</button></div><span className="shrink-0 rounded-xl bg-[#0f1b3d] px-3 py-2 text-center text-white"><b className="block text-lg">{score}%</b><small className="text-[10px] uppercase tracking-wide">fit</small></span></div><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500"><span className="inline-flex items-center gap-1"><MapPin size={12}/>{candidate.location || 'Location not listed'}</span><span className="inline-flex items-center gap-1"><UserRound size={12}/>{candidate.source || 'Source not listed'}</span></div></div>
          <div className="flex items-center justify-center gap-2 px-2 py-1 text-pink-600"><span className="h-0.5 min-w-6 flex-1 rounded bg-gradient-to-r from-pink-200 to-pink-500"/><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-pink-200 bg-white shadow-sm"><ArrowRight size={16}/></span><span className="h-0.5 min-w-6 flex-1 rounded bg-gradient-to-r from-pink-500 to-pink-200"/></div>
          <div className="rounded-xl border border-pink-100 bg-white p-3"><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-pink-700"><BriefcaseBusiness size={13}/>Matching requirement</div><b className="mt-1 block text-sm text-slate-900">{requirement.roleTitle}</b><span className="mt-1 block text-xs text-slate-500">{requirement.account} · {requirement.reqCode}</span><button type="button" className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-pink-300 bg-pink-50 px-3 py-2 text-xs font-semibold text-pink-700 shadow-sm transition hover:-translate-y-0.5 hover:border-pink-500 hover:bg-pink-600 hover:text-white hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400 focus-visible:ring-offset-2" onClick={() => setShowRequirementDetails(true)}><Eye size={14}/>View requirement</button></div>
        </div>
        <p className="mt-3 text-sm text-slate-700">{explanation}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">{matchedSkills.map(skill => <span key={skill} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"><CheckCircle2 className="mr-1 inline" size={12}/>{skill}</span>)}{missingSkills.map(skill => <span key={skill} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-500">Missing: {skill}</span>)}<span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">Experience: {experienceFit}</span><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">Location: {locationFit}</span></div>
        <p className="mt-2 text-xs text-slate-500">{recommendation}</p>
        {current && <div className={`mt-3 rounded-lg px-3 py-2 text-xs ${canReenter ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-700'}`}>Selection progress: <b>{current.stage}</b> · <b>{current.status}</b>{canReenter && ' · eligible for another cycle'}</div>}
        {canEdit && <button type="button" className="btn btn-secondary mt-3 inline-flex items-center gap-2" disabled={Boolean(alreadyActive) || busyId === candidate.id} onClick={() => void add(candidate)}><Sparkles size={15}/>{busyId === candidate.id ? 'Adding…' : alreadyActive ? 'Already in this requirement' : canReenter ? 'Start another selection cycle' : 'Add to this requirement'}</button>}
      </article>;
    })}</div> : <div className="rounded-xl border border-dashed p-8 text-center"><BriefcaseBusiness className="mx-auto text-slate-400" size={25}/><h4 className="mt-2 font-semibold">No saved profiles match this search</h4><p className="mt-1 text-sm text-slate-500">Add demo match profiles, add candidates in the Pipeline tab, or import a spreadsheet to start building the candidate database.</p></div>}
    <p className="text-xs text-slate-500">AI or demo match scores are screening guides, not hiring decisions. Candidate names, contact details, resumes, and notes are not sent to the AI provider. Review every profile before sharing it with a client.</p>
    {detailCandidate && <DetailDialog title="Candidate details" onClose={() => setDetailCandidate(null)}><div className="mb-4 flex flex-wrap items-center gap-3"><button type="button" className="btn btn-secondary inline-flex items-center gap-2" disabled={openingResume || !detailCandidate.resumeFileName} title={detailCandidate.resumeFileName ? 'Open the candidate PDF CV' : 'No CV uploaded for this candidate'} onClick={() => void viewResume(detailCandidate)}><FileText size={15}/>{openingResume ? 'Opening CV…' : 'View CV'}</button>{detailCandidate.resumeFileName ? <span className="text-xs text-slate-500">{detailCandidate.resumeFileName}</span> : <span className="text-xs text-slate-500">No CV uploaded for this candidate.</span>}</div><DetailGrid items={[
      ['Name', detailCandidate.fullName], ['Current job', detailCandidate.designation], ['Experience', detailCandidate.experienceYears == null ? '' : `${detailCandidate.experienceYears} years`], ['Location', detailCandidate.location], ['Email', detailCandidate.email], ['Phone', detailCandidate.phone], ['Skills', detailCandidate.skills?.join(', ')], ['Source', detailCandidate.source],
    ]}/></DetailDialog>}
    {showRequirementDetails && <DetailDialog title="Requirement details" onClose={() => setShowRequirementDetails(false)}><DetailGrid items={[
      ['Role', requirement.roleTitle], ['Requirement ID', requirement.reqCode], ['Client', requirement.account], ['Type', requirement.requirementType || 'Staffing'], ['Status', requirement.status], ['Positions', String(requirement.positions)], ['Experience needed', requirement.experienceRange], ['Work location', requirement.workLocation], ['Skills needed', requirement.keySkills], ['Business needs', requirement.businessNeeds], ['Commercial expectations', requirement.commercialExpectations], ['Technical stack', requirement.technicalStack?.join(', ')], ['Technical specifications', requirement.technicalSpecifications], ['Technical deliverables', requirement.technicalDeliverables], ['Summary', requirement.summary],
    ]}/></DetailDialog>}
  </section>;
}

function DetailDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  return <div className="modal-backdrop fixed inset-0 z-[80] grid place-items-center bg-[#0f1b3d]/50 p-4 backdrop-blur-sm" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-label={title}><div className="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3"><h3 className="text-lg font-bold text-slate-900">{title}</h3><button type="button" className="btn-ghost p-2" aria-label="Close details" onClick={onClose}><X size={17}/></button></div>{children}</section></div>;
}

function DetailGrid({ items }: { items: Array<[string, string | undefined]> }) {
  const visible = items.filter(([, value]) => value?.trim());
  return <dl className="grid gap-3 sm:grid-cols-2">{visible.map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm font-medium text-slate-900">{value}</dd></div>)}</dl>;
}
