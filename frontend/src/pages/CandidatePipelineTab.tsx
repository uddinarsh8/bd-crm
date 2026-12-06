import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Activity, CalendarDays, Check, Clock3, GitBranch, MessageSquareText, Plus, Search, UserRound, X } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { Requirement } from '../types';
import { formatDateTime } from '../utils/dateFormat';
import { apiEnabled, apiRequest } from '../utils/api';

const cycleKey = 'bdcrm-candidate-applications-v1';
const activityKey = 'bdcrm-candidate-activities-v1';
// This board reuses the stages already present in CRM records. Confirm the
// canonical staffing stages with the recruiting team before adding or renaming any.
// TODO: candidate interview scorecard criteria and scoring scale need team approval.
const stages = ['Added', 'Contacted', 'Connected', 'Interviewed', 'Offer Negotiation', 'Selected', 'Onboarded'];
const activityTypes = ['Call', 'Email', 'LinkedIn', 'WhatsApp', 'Meeting (formal)', 'Meeting (informal)', 'Event'];
type Candidate = { id: string; fullName: string; designation?: string; location?: string; email?: string; phone?: string };
type HistoryEntry = { stage: string; status: string; feedback?: string; interviewAt?: string; interviewerId?: string; changedAt: string };
type Cycle = { id: string; requirementId: string; candidate: Candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history: HistoryEntry[] };
type CandidateActivity = { id: string; candidateId: string; applicationId?: string; type: string; occurredAt: string; durationMinutes?: number; status: string; summary: string; nextAction?: string; nextActionDueAt?: string; loggedBy?: string; assignedTo?: string };

function readLocal<T>(key: string): T[] { try { return JSON.parse(localStorage.getItem(key) || '[]') as T[]; } catch { return []; } }
function localDateTime() { const date = new Date(); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0, 16); }
function displayStage(stage: string) { return ({ Sourced: 'Added', Submitted: 'Contacted', 'Client Review': 'Connected', L1: 'Interviewed', L2: 'Interviewed', L3: 'Interviewed' } as Record<string, string>)[stage] || stage; }

export default function CandidatePipelineTab({ requirements, selectedCandidateId, onSelectCandidate }: { requirements: Requirement[]; selectedCandidateId: string; onSelectCandidate: (id: string) => void }) {
  const { notify, canEdit, users } = useApp();
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(true);
  const [activityCycle, setActivityCycle] = useState<Cycle | null>(null);

  async function reload() {
    if (!apiEnabled) { setCycles(readLocal<Cycle>(cycleKey).filter(row => requirements.some(requirement => requirement.id === row.requirementId))); return; }
    const results = await Promise.all(requirements.map(requirement => apiRequest<Cycle[]>(`/api/requirements/${requirement.id}/candidates`).catch(() => [] as Cycle[])));
    setCycles(results.flatMap((items, index) => items.map(item => ({ ...item, requirementId: requirements[index].id }))));
  }

  useEffect(() => {
    let active = true;
    setBusy(true);
    void reload().catch(error => { if (active) notify(error instanceof Error ? error.message : 'Candidate pipeline could not be loaded.', 'error'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [requirements, notify]);

  const candidates = useMemo(() => [...new Map(cycles.map(row => [row.candidate.id, row.candidate])).values()].sort((a, b) => a.fullName.localeCompare(b.fullName)), [cycles]);
  const requirementById = useMemo(() => new Map(requirements.map(requirement => [requirement.id, requirement])), [requirements]);
  const needle = search.trim().toLowerCase();
  const visibleCycles = cycles.filter(row => (!selectedCandidateId || row.candidate.id === selectedCandidateId) && (!needle || `${row.candidate.fullName} ${row.candidate.designation || ''} ${row.candidate.location || ''} ${requirementById.get(row.requirementId)?.roleTitle || ''} ${requirementById.get(row.requirementId)?.account || ''}`.toLowerCase().includes(needle)));
  const activeCount = visibleCycles.filter(row => !['Rejected', 'Withdrawn', 'Onboarded'].includes(row.status)).length;
  const activityCount = visibleCycles.reduce((total, row) => total + (row.history?.length || 1), 0);

  async function saveCycle(row: Cycle, values: { stage: string; status: string; selectionLocked: boolean; feedback: string; interviewAt: string; interviewerId: string }) {
    if (apiEnabled) {
      await apiRequest(`/api/requirements/${row.requirementId}/candidates/${row.id}`, { method: 'PATCH', body: JSON.stringify({ ...values, feedback: values.feedback || null, interviewAt: values.interviewAt || null, interviewerId: values.interviewerId || null }) });
      await reload();
    } else {
      const all = readLocal<Cycle>(cycleKey);
      const index = all.findIndex(item => item.id === row.id);
      if (index < 0) throw new Error('Candidate cycle was not found.');
      const history = [...(all[index].history || []), { stage: values.stage, status: values.status, feedback: values.feedback || undefined, interviewAt: values.interviewAt || undefined, interviewerId: values.interviewerId || undefined, changedAt: new Date().toISOString() }];
      all[index] = { ...all[index], ...values, history };
      localStorage.setItem(cycleKey, JSON.stringify(all)); setCycles(all.filter(item => requirements.some(requirement => requirement.id === item.requirementId)));
    }
    notify('Candidate stage updated.');
  }

  async function restartCycle(row: Cycle) {
    if (apiEnabled) {
      await apiRequest(`/api/requirements/${row.requirementId}/candidates`, { method: 'POST', body: JSON.stringify({ candidateId: row.candidate.id, stage: 'Added', status: 'In Process' }) });
      await reload();
    } else {
      const all = readLocal<Cycle>(cycleKey);
      const latest = all.filter(item => item.requirementId === row.requirementId && item.candidate.id === row.candidate.id).sort((a, b) => b.cycle - a.cycle)[0];
      if (latest?.selectionLocked || (latest && !['Rejected', 'Withdrawn'].includes(latest.status))) throw new Error('This candidate already has an active selection attempt.');
      const now = new Date().toISOString();
      all.unshift({ id: `cycle-${Date.now()}`, requirementId: row.requirementId, candidate: row.candidate, cycle: (latest?.cycle || 0) + 1, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: now }] });
      localStorage.setItem(cycleKey, JSON.stringify(all)); setCycles(all.filter(item => requirements.some(requirement => requirement.id === item.requirementId)));
    }
    notify(`${row.candidate.fullName} started a new selection attempt.`);
  }

  return <section className="card space-y-4 p-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="import-eyebrow">CANDIDATE JOURNEY</p><h3 className="text-lg font-bold text-slate-900">Candidate pipeline</h3><p className="text-sm text-slate-500">Follow every candidate through the stages. Each card stays under its current stage.</p></div><div className="flex flex-wrap gap-2"><label className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input pl-9" placeholder="Search candidate or role" value={search} onChange={event => setSearch(event.target.value)}/></label><select className="input min-w-48" aria-label="Filter by candidate" value={selectedCandidateId} onChange={event => onSelectCandidate(event.target.value)}><option value="">All candidates</option>{candidates.map(person => <option key={person.id} value={person.id}>{person.fullName}</option>)}</select></div></div>
    <div className="grid gap-2 sm:grid-cols-3"><Metric label="Candidates in view" value={new Set(visibleCycles.map(row => row.candidate.id)).size}/><Metric label="Active candidate journeys" value={activeCount}/><Metric label="Recorded pipeline steps" value={activityCount}/></div>
    {busy ? <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">Loading candidate pipeline…</p> : !visibleCycles.length ? <div className="rounded-xl border border-dashed p-8 text-center"><UserRound className="mx-auto text-slate-400"/><h4 className="mt-2 font-semibold text-slate-800">No candidate journeys to show</h4><p className="mt-1 text-sm text-slate-500">Add a candidate to a staffing requirement to start their selection journey.</p></div> : <div className="candidate-stage-board overflow-x-auto pb-3"><div className="grid min-w-[1540px] grid-cols-7 gap-3">{stages.map((stage, index) => {
      const stageCycles = visibleCycles.filter(row => displayStage(row.stage) === stage).sort((a, b) => a.candidate.fullName.localeCompare(b.candidate.fullName));
      return <section key={stage} className="candidate-stage-lane min-h-80 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5"><header className="mb-3 border-b border-slate-200 pb-2"><div className="flex items-center justify-between gap-2"><h4 className="text-sm font-bold text-[#0f1b3d]"><span className="mr-1.5 text-[10px] text-slate-400">{String(index + 1).padStart(2, '0')}</span>{stage}</h4><span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">{stageCycles.length}</span></div></header><div className="space-y-2">{stageCycles.map(row => <CandidateStageCard key={row.id} row={row} requirement={requirementById.get(row.requirementId)} canEdit={canEdit} users={users} onSave={values => saveCycle(row, values)} onLog={() => setActivityCycle(row)} onRestart={() => { void restartCycle(row).catch(error => notify(error instanceof Error ? error.message : 'Could not start a new attempt.', 'error')); }}/>)}</div>{stageCycles.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 bg-white/70 p-3 text-center text-xs text-slate-400">No candidates at this stage</p>}</section>;
    })}</div></div>}
    {activityCycle && <CandidateActivityDialog row={activityCycle} users={users} onClose={() => setActivityCycle(null)} notify={notify}/>}
  </section>;
}

function Metric({ label, value }: { label: string; value: number }) { return <div className="rounded-xl bg-slate-50 px-4 py-3"><span className="text-xs text-slate-500">{label}</span><b className="mt-1 block text-xl text-slate-900">{value}</b></div>; }

function CandidateStageCard({ row, requirement, canEdit, users, onSave, onLog, onRestart }: { row: Cycle; requirement?: Requirement; canEdit: boolean; users: Array<{ id: string; name: string; isActive: boolean }>; onSave: (values: { stage: string; status: string; selectionLocked: boolean; feedback: string; interviewAt: string; interviewerId: string }) => Promise<void>; onLog: () => void; onRestart: () => void }) {
  const [editing, setEditing] = useState(false);
  const [stage, setStage] = useState(row.stage);
  const [status, setStatus] = useState(row.status);
  const [feedback, setFeedback] = useState('');
  const [interviewAt, setInterviewAt] = useState('');
  const [interviewerId, setInterviewerId] = useState('');
  const [lock, setLock] = useState(row.selectionLocked);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setStage(row.stage); setStatus(row.status); setLock(row.selectionLocked); }, [row.stage, row.status, row.selectionLocked]);
  const latest = row.history?.[row.history.length - 1];
  const closed = ['Rejected', 'Withdrawn'].includes(row.status);
  const final = status === 'Selected' || status === 'Onboarded';
  return <article className="candidate-stage-card rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h5 className="flex items-center gap-1.5 break-words text-sm font-bold text-slate-900"><UserRound size={14} className="shrink-0 text-pink-600"/>{row.candidate.fullName}</h5><p className="mt-1 text-xs text-slate-500">{row.candidate.designation || 'Role not listed'}</p></div><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${closed ? 'bg-rose-50 text-rose-700' : row.selectionLocked ? 'bg-emerald-50 text-emerald-700' : 'bg-pink-50 text-pink-700'}`}>{closed ? row.status : row.selectionLocked ? 'Selected' : row.status}</span></div><div className="mt-2 space-y-1 text-xs text-slate-600"><p><b>Requirement:</b> {requirement?.roleTitle || 'Staffing role'}</p><p><b>Client:</b> {requirement?.account || 'Client'} · Selection attempt {row.cycle}</p>{row.candidate.location && <p><b>Location:</b> {row.candidate.location}</p>}</div>{latest?.feedback && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">{latest.feedback}</p>}
    <div className="mt-3 flex flex-wrap gap-1.5"><button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={onLog}><MessageSquareText size={13}/>Log activity</button>{canEdit && !row.selectionLocked && <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setEditing(open => !open)}>{editing ? <X size={13}/> : <GitBranch size={13}/>} {editing ? 'Close' : 'Move stage'}</button>}{canEdit && closed && !row.selectionLocked && <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={onRestart}><Plus size={13}/>New attempt</button>}</div>
    {editing && canEdit && <form className="mt-3 space-y-2 border-t border-slate-100 pt-3" onSubmit={async event => { event.preventDefault(); setSaving(true); try { await onSave({ stage, status, selectionLocked: final && lock, feedback, interviewAt, interviewerId }); setEditing(false); setFeedback(''); } finally { setSaving(false); } }}><label className="block text-xs text-slate-500">Stage<select className="input mt-1 w-full" value={stage} onChange={event => setStage(event.target.value)}>{!stages.includes(row.stage) && <option>{row.stage}</option>}{stages.map(value => <option key={value}>{value}</option>)}</select></label><label className="block text-xs text-slate-500">Status<select className="input mt-1 w-full" value={status} onChange={event => setStatus(event.target.value)}>{['In Process', 'Rejected', 'Withdrawn', 'Selected', 'Onboarded'].map(value => <option key={value}>{value}</option>)}</select></label>{final && <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={lock} onChange={event => setLock(event.target.checked)}/>Confirm final selection</label>}<label className="block text-xs text-slate-500">Interview date<input className="input mt-1 w-full" type="datetime-local" value={interviewAt} onChange={event => setInterviewAt(event.target.value)}/></label><label className="block text-xs text-slate-500">Interviewer<select className="input mt-1 w-full" value={interviewerId} onChange={event => setInterviewerId(event.target.value)}><option value="">Choose interviewer</option>{users.filter(user => user.isActive).map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label><label className="block text-xs text-slate-500">Feedback<input className="input mt-1 w-full" value={feedback} onChange={event => setFeedback(event.target.value)} placeholder="Progress or interview notes"/></label><button className="btn w-full px-2 py-2 text-xs" disabled={saving || (final && !lock)}>{saving ? 'Saving…' : 'Save stage'}</button></form>}
  </article>;
}

function CandidateActivityDialog({ row, users, onClose, notify }: { row: Cycle; users: Array<{ id: string; name: string; isActive: boolean }>; onClose: () => void; notify: (message: string, tone?: 'success' | 'error' | 'info') => void }) {
  const { canEdit, userName } = useApp();
  const [activities, setActivities] = useState<CandidateActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState('Call');
  const [occurredAt, setOccurredAt] = useState(localDateTime());
  const [durationMinutes, setDurationMinutes] = useState('');
  const [status, setStatus] = useState('Completed');
  const [summary, setSummary] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextActionDueAt, setNextActionDueAt] = useState('');
  useEffect(() => {
    let active = true;
    const load = apiEnabled ? apiRequest<CandidateActivity[]>(`/api/candidates/${row.candidate.id}/activities`) : Promise.resolve(readLocal<CandidateActivity>(activityKey).filter(item => item.candidateId === row.candidate.id));
    void load.then(items => { if (active) setActivities(items); }).catch(error => { if (active) notify(error instanceof Error ? error.message : 'Candidate activities could not be loaded.', 'error'); }).finally(() => { if (active) setLoading(false); });
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', keydown);
    return () => { active = false; window.removeEventListener('keydown', keydown); };
  }, [row.candidate.id, notify, onClose]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!summary.trim()) { notify('Add a short activity summary.', 'error'); return; }
    if (Boolean(nextAction.trim()) !== Boolean(nextActionDueAt)) { notify('Enter both the next action and its due date.', 'error'); return; }
    setSaving(true);
    try {
      const payload = { applicationId: row.id, type, occurredAt: new Date(occurredAt).toISOString(), durationMinutes: durationMinutes ? Number(durationMinutes) : null, status, summary: summary.trim(), nextAction: nextAction.trim() || null, nextActionDueAt: nextActionDueAt ? new Date(nextActionDueAt).toISOString() : null };
      let saved: CandidateActivity;
      if (apiEnabled) saved = await apiRequest<CandidateActivity>(`/api/candidates/${row.candidate.id}/activities`, { method: 'POST', body: JSON.stringify(payload) });
      else {
        saved = { ...payload, id: `candidate-activity-${Date.now()}`, candidateId: row.candidate.id, occurredAt: payload.occurredAt, durationMinutes: payload.durationMinutes ?? undefined, nextAction: payload.nextAction || undefined, nextActionDueAt: payload.nextActionDueAt || undefined, loggedBy: userName, assignedTo: userName };
        const all = readLocal<CandidateActivity>(activityKey); all.unshift(saved); localStorage.setItem(activityKey, JSON.stringify(all));
      }
      setActivities(current => [saved, ...current]); setSummary(''); setNextAction(''); setNextActionDueAt(''); setDurationMinutes(''); notify('Candidate activity saved.');
    } catch (error) { notify(error instanceof Error ? error.message : 'Candidate activity could not be saved.', 'error'); }
    finally { setSaving(false); }
  }

  return <div className="modal-backdrop fixed inset-0 z-[80] grid place-items-center bg-[#0f1b3d]/55 p-3 backdrop-blur-sm" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="candidate-activity-dialog max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-label={`Activities for ${row.candidate.fullName}`}><header className="mb-4 flex items-start justify-between gap-3 border-b border-slate-100 pb-3"><div><p className="import-eyebrow">CANDIDATE ENGAGEMENT</p><h3 className="text-lg font-bold text-slate-900">Log activity · {row.candidate.fullName}</h3><p className="text-sm text-slate-500">{row.candidate.designation || 'Candidate'} · selection attempt {row.cycle}</p></div><button type="button" className="btn-ghost p-2" onClick={onClose} aria-label="Close"><X size={17}/></button></header>
    {canEdit && <form className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2" onSubmit={save}><label className="text-sm text-slate-600">Activity type<select className="input mt-1 w-full" value={type} onChange={event => setType(event.target.value)}>{activityTypes.map(value => <option key={value}>{value}</option>)}</select></label><label className="text-sm text-slate-600">Date and time<input className="input mt-1 w-full" type="datetime-local" required value={occurredAt} onChange={event => setOccurredAt(event.target.value)}/></label><label className="text-sm text-slate-600">Duration (minutes)<input className="input mt-1 w-full" type="number" min="0" max="1440" value={durationMinutes} onChange={event => setDurationMinutes(event.target.value)} placeholder="Optional"/></label><label className="text-sm text-slate-600">Status<select className="input mt-1 w-full" value={status} onChange={event => setStatus(event.target.value)}>{['Completed', 'Scheduled', 'Cancelled'].map(value => <option key={value}>{value}</option>)}</select></label><label className="text-sm text-slate-600 sm:col-span-2">What happened?<textarea className="input mt-1 w-full" maxLength={500} required rows={2} value={summary} onChange={event => setSummary(event.target.value)} placeholder="Add a call, email, interview, or other candidate interaction summary"/></label><label className="text-sm text-slate-600">Next action (optional)<input className="input mt-1 w-full" value={nextAction} onChange={event => setNextAction(event.target.value)} placeholder="For example: arrange technical interview"/></label><label className="text-sm text-slate-600">Next action due<input className="input mt-1 w-full" type="datetime-local" value={nextActionDueAt} onChange={event => setNextActionDueAt(event.target.value)}/></label><button className="btn sm:col-span-2" disabled={saving}><Activity size={15}/>{saving ? 'Saving activity…' : 'Save candidate activity'}</button></form>}
    <div className="mt-5"><h4 className="mb-2 font-semibold text-slate-900">Activity history</h4>{loading ? <p className="text-sm text-slate-500">Loading activities…</p> : activities.length ? <div className="space-y-2">{activities.map(item => <article key={item.id} className="rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex items-center gap-2 font-semibold text-slate-800"><span className="rounded-lg bg-pink-50 p-2 text-pink-600"><MessageSquareText size={14}/></span>{item.type} <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium">{item.status}</span></span><time className="text-xs text-slate-500">{formatDateTime(item.occurredAt)}</time></div><p className="mt-2 text-sm text-slate-700">{item.summary}</p><div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">{item.durationMinutes != null && <span className="inline-flex items-center gap-1"><Clock3 size={12}/>{item.durationMinutes} min</span>}{item.assignedTo && <span>Owner: {item.assignedTo}</span>}{item.loggedBy && <span>Logged by: {item.loggedBy}</span>}{item.nextAction && <span>Next: {item.nextAction}{item.nextActionDueAt ? ` · ${formatDateTime(item.nextActionDueAt)}` : ''}</span>}</div></article>)}</div> : <p className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-500">No candidate activities recorded yet. Log the first interaction above.</p>}</div>
    </section></div>;
}
