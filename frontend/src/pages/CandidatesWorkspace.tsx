import { useEffect, useMemo, useState } from 'react';
import { BriefcaseBusiness, FileSpreadsheet, GitBranch, IdCard, ShieldCheck, UsersRound } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { FancySelect } from '../components/FancySelect';
import CandidateImport from './CandidateImport';
import CandidateMatching from './CandidateMatching';
import CandidateDirectoryTab from './CandidateDirectoryTab';
import CandidatePipelineTab from './CandidatePipelineTab';
import CandidateChecksTab from './CandidateChecksTab';
import { apiEnabled, apiRequest } from '../utils/api';

export default function CandidatesWorkspace() {
  const { requirements, canEdit, notify, role } = useApp();
  const canAccessPrivateCandidateRecords = ['Administrator', 'BD Lead', 'User'].includes(role);
  const staffingRequirements = useMemo(
    () => requirements.filter(requirement => (requirement.requirementType || 'Staffing') === 'Staffing')
      .slice().sort((a, b) => a.roleTitle.localeCompare(b.roleTitle)),
    [requirements],
  );
  const [selectedId, setSelectedId] = useState('');
  const [section, setSection] = useState<'candidates' | 'pipeline' | 'matching' | 'import' | 'background' | 'identity'>('candidates');
  const [selectedCandidateId, setSelectedCandidateId] = useState('');

  useEffect(() => {
    if (!staffingRequirements.some(requirement => requirement.id === selectedId)) {
      setSelectedId(staffingRequirements[0]?.id ?? '');
    }
  }, [staffingRequirements, selectedId]);

  const selectedRequirement = staffingRequirements.find(requirement => requirement.id === selectedId);

  async function addMatchingCandidate(candidate: { id: string; fullName: string; email?: string; phone?: string; designation?: string; skills?: string[]; location?: string; source?: string }) {
    if (!selectedRequirement) return;
    if (apiEnabled) {
      const response = await apiRequest<{ cycle: number }>(`/api/requirements/${selectedRequirement.id}/candidates`, { method: 'POST', body: JSON.stringify({ candidateId: candidate.id, stage: 'Added', status: 'In Process' }) });
      notify(`${candidate.fullName} added to cycle ${response.cycle}.`);
      return;
    }
    const key = 'bdcrm-candidate-applications-v1';
    const rows = (() => { try { return JSON.parse(localStorage.getItem(key) || '[]') as Array<{ id: string; requirementId: string; candidate: typeof candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history: Array<{ stage: string; status: string; changedAt: string }> }>; } catch { return []; } })();
    const previous = rows.filter(row => row.requirementId === selectedRequirement.id && row.candidate.id === candidate.id).sort((a, b) => b.cycle - a.cycle)[0];
    if (previous && (previous.selectionLocked || !['Rejected', 'Withdrawn'].includes(previous.status))) throw new Error('This candidate already has an active selection cycle for this requirement.');
    const cycle = (previous?.cycle || 0) + 1;
    const now = new Date().toISOString();
    rows.unshift({ id: `cycle-${Date.now()}`, requirementId: selectedRequirement.id, candidate, cycle, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: now }] });
    localStorage.setItem(key, JSON.stringify(rows));
    notify(`${candidate.fullName} added to cycle ${cycle}.`);
  }

  return <div className="space-y-4">
    <section className="card flex flex-wrap items-end justify-between gap-4 p-5">
      <div>
        <p className="import-eyebrow">RECRUITMENT WORKSPACE</p>
        <h2 className="text-xl font-bold text-slate-900">Candidate database</h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">Find and manage candidates against a staffing requirement. Candidate profiles remain available for future roles, including when a previous selection cycle ends.</p>
      </div>
      {staffingRequirements.length > 0 && (section === 'matching' || section === 'import') && <label className="w-full max-w-md text-sm font-medium text-slate-700">
        Choose a requirement
        <FancySelect className="input mt-1 w-full" value={selectedId} onChange={event => setSelectedId(event.target.value)}>
          {staffingRequirements.map(requirement => <option key={requirement.id} value={requirement.id}>{requirement.roleTitle} · {requirement.account} · {requirement.reqCode}</option>)}
        </FancySelect>
      </label>}
    </section>

    <nav className="flex flex-wrap gap-2" aria-label="Candidate sections">
      <button type="button" aria-pressed={section === 'candidates'} onClick={() => setSection('candidates')} className={`btn-ghost ${section === 'candidates' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><UsersRound size={15}/> Candidates</button>
      <button type="button" aria-pressed={section === 'pipeline'} onClick={() => setSection('pipeline')} className={`btn-ghost ${section === 'pipeline' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><GitBranch size={15}/> Pipeline</button>
      <button type="button" aria-pressed={section === 'matching'} onClick={() => setSection('matching')} className={`btn-ghost ${section === 'matching' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><BriefcaseBusiness size={15}/> Matching</button>
      <button type="button" aria-pressed={section === 'import'} onClick={() => setSection('import')} className={`btn-ghost ${section === 'import' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><FileSpreadsheet size={15}/> Import from Excel</button>
      {canAccessPrivateCandidateRecords && <button type="button" aria-pressed={section === 'background'} onClick={() => setSection('background')} className={`btn-ghost ${section === 'background' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><ShieldCheck size={15}/> Background check</button>}
      {canAccessPrivateCandidateRecords && <button type="button" aria-pressed={section === 'identity'} onClick={() => setSection('identity')} className={`btn-ghost ${section === 'identity' ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white' : ''}`}><IdCard size={15}/> ID & photo</button>}
    </nav>

    {section === 'candidates' ? <CandidateDirectoryTab requirements={staffingRequirements} selectedRequirementId={selectedId} onSelectRequirement={setSelectedId} onViewPipeline={candidateId => { setSelectedCandidateId(candidateId); setSection('pipeline'); }}/>
    : section === 'pipeline' ? <CandidatePipelineTab requirements={staffingRequirements} selectedCandidateId={selectedCandidateId} onSelectCandidate={setSelectedCandidateId}/>
    : selectedRequirement && section === 'matching' ? <CandidateMatching requirement={selectedRequirement} canEdit={canEdit} onAdd={addMatchingCandidate}/>
    : selectedRequirement && section === 'import' ? <CandidateImport requirementId={selectedRequirement.id}/>
    : section === 'background' || section === 'identity' ? <CandidateChecksTab tab={section} candidateId={selectedCandidateId} onCandidateChange={setSelectedCandidateId}/>
    : <section className="card border-dashed p-8 text-center">
      <BriefcaseBusiness className="mx-auto text-slate-400" size={26}/>
      <h3 className="mt-3 font-semibold text-slate-900">Add a staffing requirement first</h3>
      <p className="mt-1 text-sm text-slate-500">Once a role is added under Requirements, choose it here to source candidates and track their progress.</p>
    </section>}
  </div>;
}
