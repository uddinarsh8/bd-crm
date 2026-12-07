import { FancySelect } from '../components/FancySelect';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BriefcaseBusiness, CalendarDays, ChevronDown, CircleDollarSign, Clock3, FileSpreadsheet, Filter, Inbox, MapPin, MoreVertical, Plus, Search, Tag, UsersRound, X } from 'lucide-react';
import { PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import type { EngagementType, PositionRecord, PositionStatus, Requirement } from '../types';
import { apiEnabled, apiRequest } from '../utils/api';
import RequirementCandidates from './RequirementCandidates';
import type { BusinessFlow } from '../utils/businessFlow';
import { formatDate } from '../utils/dateFormat';
import RequirementCsvImport from './RequirementCsvImport';

type RequirementCycleSummary = {
  requirementId: string;
  stage: string;
  status: string;
  history?: Array<{ stage: string; interviewAt?: string }>;
};

const TODAY = () => new Date().toISOString().slice(0, 10);
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value || 0);
const engagementTypes: EngagementType[] = ['Contract', 'Permanent hire', 'Project/RPO'];
const positionStatuses: PositionStatus[] = ['Open', 'Profiles Shared', 'Interviewing', 'Offered', 'Joined', 'Dropped', 'Cancelled'];

function totals(requirement: Requirement) {
  const type = requirement.engagementType || 'Contract';
  const positions = requirement.positions || 0;
  const potential = type === 'Contract' ? positions * (requirement.monthlyBillRate || 0) * (requirement.durationMonths || 0)
    : type === 'Permanent hire' ? positions * (requirement.feePerHire || 0) : (requirement.projectValue || 0);
  const joined = (requirement.positionsData || []).filter(position => position.status === 'Joined');
  const realised = joined.reduce((sum, position) => sum + (type === 'Contract' ? position.actualRateOrFee * (requirement.durationMonths || 0)
    : type === 'Permanent hire' ? position.actualRateOrFee : (requirement.projectValue || 0) / Math.max(positions, 1)), 0);
  const realisedBottomLine = joined.reduce((sum, position) => sum + (type === 'Project/RPO' ? (requirement.projectValue || 0) / Math.max(positions, 1)
    : position.actualRateOrFee * (type === 'Contract' ? (requirement.durationMonths || 0) : 1)) * (position.actualMarginPercent || 0) / 100, 0);
  return { potential, expectedBottomLine: potential * (requirement.expectedMarginPercent || 0) / 100, joined: joined.length, realised, realisedBottomLine };
}

function deriveRequirementStatus(positions: PositionRecord[]) {
  const joined = positions.filter(position => position.status === 'Joined').length;
  const cancelled = positions.filter(position => position.status === 'Cancelled').length;
  if (joined && joined + cancelled === positions.length) return 'Closed Won';
  if (joined) return 'Partially Filled';
  if (positions.length && cancelled === positions.length) return 'Closed Lost';
  if (positions.some(position => position.status === 'Offered')) return 'Offer Made';
  if (positions.some(position => position.status === 'Interviewing')) return 'Interviews';
  if (positions.some(position => position.status === 'Profiles Shared')) return 'Profiles Shared';
  return 'New';
}

export default function RequirementsPage({ flow = 'recruitment' }: { flow?: BusinessFlow } = {}) {
  const { requirements, setRequirements, contacts, setContacts, activities, users, userName, canEdit, role, addAudit, refreshFromApi, notify } = useApp();
  const canApproveStatus = role === 'Administrator' || role === 'BD Lead';
  const [activeFlow, setActiveFlow] = useState<'Staffing' | 'Tech solutions'>(flow === 'solutions' ? 'Tech solutions' : 'Staffing');
  useEffect(() => setActiveFlow(flow === 'solutions' ? 'Tech solutions' : 'Staffing'), [flow]);
  const [expanded, setExpanded] = useState('');
  const [movingRequirementId, setMovingRequirementId] = useState('');
  const [positionDrafts, setPositionDrafts] = useState<Record<string, PositionRecord>>({});
  const [requirementDrafts, setRequirementDrafts] = useState<Record<string, Requirement>>({});
  const [marginTouched, setMarginTouched] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusTab, setStatusTab] = useState('All Requirements');
  const [sortOrder, setSortOrder] = useState('newest');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [accountFilter, setAccountFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [cycleSummaries, setCycleSummaries] = useState<RequirementCycleSummary[]>([]);
  const [marginDefaults, setMarginDefaults] = useState<Record<string, string>>({ Contract: '20', 'Permanent hire': '20', 'Project/RPO': '20' });
  const [form, setForm] = useState({ contactId: contacts[0]?.id || '', meetingId: '', bdOwner: userName, requirementType: 'Staffing' as 'Staffing'|'Business'|'Technical', businessNeeds: '', commercialExpectations: '', technicalStack: '', technicalSpecifications: '', technicalDeliverables: '', roleTitle: '', keySkills: '', positions: '1', experienceRange: '', workLocation: contacts[0]?.location || 'Bangalore', engagementType: 'Contract' as EngagementType, monthlyBillRate: '', durationMonths: '12', feePerHire: '', projectValue: '', expectedMarginPercent: '20', summary: '' });
  useEffect(() => {
    setForm(current => current.bdOwner ? current : { ...current, bdOwner: userName });
  }, [userName]);
  useEffect(() => {
    if (!apiEnabled || marginTouched) return;
    void apiRequest<Record<string, unknown>>('/api/lookups').then(values => {
      const configured = values.DefaultMargins as Record<string, string> | undefined;
      if (configured) {
        setMarginDefaults(current => ({ ...current, ...configured }));
        setForm(current => ({ ...current, expectedMarginPercent: configured[current.engagementType] || current.expectedMarginPercent }));
      }
    }).catch(() => undefined);
  }, [marginTouched]);
  const meetings = activities.filter(activity => activity.type === 'Meeting (formal)' && activity.meetingLevel && activity.attendees);
  const visibleRequirements = useMemo(() => requirements.filter(requirement => activeFlow === 'Staffing'
    ? (requirement.requirementType || 'Staffing') === 'Staffing'
    : requirement.requirementType === 'Business' || requirement.requirementType === 'Technical'), [requirements, activeFlow]);
  const total = useMemo(() => visibleRequirements.reduce((sum, requirement) => {
    const row = totals(requirement);
    return { potential: sum.potential + row.potential, expected: sum.expected + row.expectedBottomLine, realised: sum.realised + row.realised, realisedBottomLine: sum.realisedBottomLine + row.realisedBottomLine };
  }, { potential: 0, expected: 0, realised: 0, realisedBottomLine: 0 }), [visibleRequirements]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (apiEnabled) {
        const responses = await Promise.all(visibleRequirements.map(requirement => apiRequest<RequirementCycleSummary[]>(`/api/requirements/${requirement.id}/candidates`).catch(() => [])));
        if (active) setCycleSummaries(responses.flat());
        return;
      }
      try {
        const rows = JSON.parse(localStorage.getItem('bdcrm-candidate-applications-v1') || '[]') as RequirementCycleSummary[];
        if (active) setCycleSummaries(rows.filter(row => visibleRequirements.some(requirement => requirement.id === row.requirementId)));
      } catch { if (active) setCycleSummaries([]); }
    };
    void load();
    return () => { active = false; };
  }, [visibleRequirements]);

  const statusTabs = [
    { label: 'All Requirements', count: visibleRequirements.length },
    { label: 'New', count: visibleRequirements.filter(item => item.status === 'New').length },
    { label: 'In Progress', count: visibleRequirements.filter(item => !['New', 'Closed Won', 'Closed Lost', 'Hired', 'Closed'].includes(item.status)).length },
    { label: 'Hired', count: visibleRequirements.filter(item => ['Closed Won', 'Hired'].includes(item.status)).length },
    { label: 'Closed', count: visibleRequirements.filter(item => ['Closed Lost', 'Closed'].includes(item.status)).length },
  ];
  const filteredRequirements = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const rows = visibleRequirements.filter(item => {
      const matchesStatus = statusTab === 'All Requirements'
        || (statusTab === 'New' && item.status === 'New')
        || (statusTab === 'In Progress' && !['New', 'Closed Won', 'Closed Lost', 'Hired', 'Closed'].includes(item.status))
        || (statusTab === 'Hired' && ['Closed Won', 'Hired'].includes(item.status))
        || (statusTab === 'Closed' && ['Closed Lost', 'Closed'].includes(item.status));
      const searchText = `${item.reqCode} ${item.roleTitle} ${item.account} ${item.workLocation} ${item.keySkills} ${item.raisedBy} ${item.bdOwner}`.toLowerCase();
      return matchesStatus && (!query || searchText.includes(query)) && (!accountFilter || item.account === accountFilter) && (!ownerFilter || item.bdOwner === ownerFilter);
    });
    return rows.sort((a, b) => sortOrder === 'oldest' ? a.dateReceived.localeCompare(b.dateReceived)
      : sortOrder === 'title' ? a.roleTitle.localeCompare(b.roleTitle)
      : sortOrder === 'value' ? totals(b).potential - totals(a).potential
      : b.dateReceived.localeCompare(a.dateReceived));
  }, [visibleRequirements, searchQuery, statusTab, accountFilter, ownerFilter, sortOrder]);
  const accountsForFilter = [...new Set(visibleRequirements.map(item => item.account).filter(Boolean))].sort();
  const ownersForFilter = [...new Set(visibleRequirements.map(item => item.bdOwner).filter(Boolean))].sort();

  async function createRequirement(event: React.FormEvent) {
    event.preventDefault();
    const contact = contacts.find(item => item.id === form.contactId);
    const meeting = meetings.find(item => item.id === form.meetingId);
    const commercialAmount = form.engagementType === 'Contract' ? Number(form.monthlyBillRate) : form.engagementType === 'Permanent hire' ? Number(form.feePerHire) : Number(form.projectValue);
    const staffingTermsInvalid = form.requirementType === 'Staffing' && (!Number.isFinite(commercialAmount) || commercialAmount <= 0 || (form.engagementType === 'Contract' && Number(form.durationMonths) < 1));
    if (!contact || (Boolean(form.meetingId) && (!meeting || !meeting.contactIds.includes(contact.id))) || !form.roleTitle.trim() || staffingTermsInvalid) {
      window.alert('Choose a stakeholder and enter a title. Staffing requirements also need valid commercial terms.');
      return;
    }
    const quantity = Math.max(1, Number(form.positions) || 1);
    if (apiEnabled) {
      try {
        await apiRequest('/api/requirements', { method: 'POST', body: JSON.stringify({ contactId: contact.id, bdOwner: form.bdOwner, sourceMeetingId: meeting?.id || null, requirementType: form.requirementType, businessNeeds: form.businessNeeds || null, commercialExpectations: form.commercialExpectations || null, technicalStack: form.technicalStack.split(',').map(item=>item.trim()).filter(Boolean), technicalSpecifications: form.technicalSpecifications || null, technicalDeliverables: form.technicalDeliverables || null, roleTitle: form.roleTitle.trim(), skills: form.keySkills, positionsRequested: quantity, experienceRange: form.experienceRange || null, workLocation: form.workLocation || null, engagementType: form.engagementType, monthlyBillRate: form.requirementType === 'Staffing' && form.engagementType === 'Contract' ? Number(form.monthlyBillRate) : null, contractMonths: form.requirementType === 'Staffing' && form.engagementType === 'Contract' ? Number(form.durationMonths) : null, feePerHire: form.requirementType === 'Staffing' && form.engagementType === 'Permanent hire' ? Number(form.feePerHire) : null, projectValue: form.requirementType === 'Staffing' && form.engagementType === 'Project/RPO' ? Number(form.projectValue) : null, expectedMarginPercent: Number(form.expectedMarginPercent), summary: form.summary.trim() }) });
        await refreshFromApi(); notify('Requirement saved.');
        setForm(current => ({ ...current, roleTitle: '', keySkills: '', positions: '1', meetingId: '', summary: '' }));
      } catch (error) { window.alert(error instanceof Error ? error.message : 'Requirement could not be saved.'); }
      return;
    }
    const positionsData: PositionRecord[] = Array.from({ length: quantity }, (_, index) => ({
      id: `pos-${Date.now()}-${index}`, candidateName: '', status: 'Open', joiningDate: '', actualRateOrFee: 0, actualMarginPercent: 0,
    }));
    const requirement: Requirement = {
      id: `req-${Date.now()}`, reqCode: `REQ-${TODAY().slice(0, 4)}-${String(requirements.length + 1).padStart(3, '0')}`,
      raisedBy: contact.fullName, raisedByContactId: contact.id, sourceMeeting: meeting?.id || '', requirementType: form.requirementType, businessNeeds: form.businessNeeds, commercialExpectations: form.commercialExpectations, technicalStack: form.technicalStack.split(',').map(item=>item.trim()).filter(Boolean), technicalSpecifications: form.technicalSpecifications, technicalDeliverables: form.technicalDeliverables, roleTitle: form.roleTitle.trim(),
      keySkills: form.keySkills, positions: quantity, experienceRange: form.experienceRange, workLocation: form.workLocation,
      dateReceived: TODAY(), status: 'New', bdOwner: form.bdOwner, account: contact.account, engagementType: form.engagementType,
      monthlyBillRate: Number(form.monthlyBillRate) || 0, durationMonths: Number(form.durationMonths) || 0,
      feePerHire: Number(form.feePerHire) || 0, projectValue: Number(form.projectValue) || 0,
      expectedMarginPercent: Number(form.expectedMarginPercent) || 0, actualMarginPercent: 0, positionsData, summary: form.summary,
    };
    setRequirements(current => [requirement, ...current]);
    setContacts(current => current.map(item => item.id === contact.id ? { ...item, highestStage: 'Requirement' } : item));
    addAudit({ action: 'Requirement created', entityType: 'Requirement', recordId: requirement.reqCode, newValue: JSON.stringify({ roleTitle: requirement.roleTitle, requirementType: requirement.requirementType, positions: quantity, meetingId: meeting?.id || null }) });
    notify('Requirement saved.');
    setForm(current => ({ ...current, roleTitle: '', keySkills: '', positions: '1', meetingId: '', summary: '' }));
  }

  async function changeRequirementStatus(requirement: Requirement, status: string) {
    if (status === requirement.status) return;
    if (apiEnabled) {
      try { await apiRequest(`/api/requirements/${requirement.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); await refreshFromApi(); setMovingRequirementId(requirement.id); window.setTimeout(() => setMovingRequirementId(current => current === requirement.id ? '' : current), 220); notify('Requirement stage updated.'); }
      catch (error) { window.alert(error instanceof Error ? error.message : 'Requirement status could not be saved.'); }
      return;
    }
    const nextStatus = status === 'On Hold' ? 'On Hold' : deriveRequirementStatus(requirement.positionsData || []);
    setRequirements(current => current.map(item => item.id === requirement.id ? { ...item, status: nextStatus } : item));
    setMovingRequirementId(requirement.id);
    window.setTimeout(() => setMovingRequirementId(current => current === requirement.id ? '' : current), 220);
    addAudit({ action: 'Requirement status change', entityType: 'Requirement', recordId: requirement.reqCode, previousValue: requirement.status, newValue: nextStatus });
    notify('Requirement stage updated.');
  }

  function editRequirement(requirement: Requirement) {
    setRequirementDrafts(current => current[requirement.id] ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== requirement.id)) : ({ ...current, [requirement.id]: { ...requirement, positionsData: [...(requirement.positionsData || [])] } }));
  }

  function changeRequirementDraft(requirement: Requirement, changes: Partial<Requirement>) {
    setRequirementDrafts(current => ({ ...current, [requirement.id]: { ...(current[requirement.id] || requirement), ...changes } }));
  }

  async function saveRequirement(requirement: Requirement) {
    const draft = requirementDrafts[requirement.id];
    if (!draft) return;
    const positionsRequested = Number(draft.positions);
    const isStaffing = (draft.requirementType || 'Staffing') === 'Staffing';
    const commercialAmount = draft.engagementType === 'Contract' ? Number(draft.monthlyBillRate) : draft.engagementType === 'Permanent hire' ? Number(draft.feePerHire) : Number(draft.projectValue);
    const duration = Number(draft.durationMonths);
    if (!draft.roleTitle.trim() || (isStaffing && (!Number.isInteger(positionsRequested) || positionsRequested < 1 || !Number.isFinite(commercialAmount) || commercialAmount <= 0 || (draft.engagementType === 'Contract' && (!Number.isInteger(duration) || duration < 1)))) || (isStaffing && role !== 'User' && (!Number.isFinite(Number(draft.expectedMarginPercent)) || Number(draft.expectedMarginPercent) < 0 || Number(draft.expectedMarginPercent) > 100))) {
      window.alert(isStaffing ? 'Enter a role, at least one position, and valid commercial terms. Margin must be between 0% and 100%.' : 'Enter a role title.');
      return;
    }
    const payload = { roleTitle: draft.roleTitle.trim(), skills: draft.keySkills || null, positionsRequested: Math.max(1, positionsRequested), experienceRange: draft.experienceRange || null, workLocation: draft.workLocation || null, monthlyBillRate: isStaffing && draft.engagementType === 'Contract' ? Number(draft.monthlyBillRate) : null, contractMonths: isStaffing && draft.engagementType === 'Contract' ? Number(draft.durationMonths) : null, feePerHire: isStaffing && draft.engagementType === 'Permanent hire' ? Number(draft.feePerHire) : null, projectValue: isStaffing && draft.engagementType === 'Project/RPO' ? Number(draft.projectValue) : null, expectedMarginPercent: !isStaffing || role === 'User' ? undefined : Number(draft.expectedMarginPercent), summary: (draft.summary || '').trim(), businessNeeds: draft.businessNeeds || null, commercialExpectations: draft.commercialExpectations || null, technicalStack: draft.technicalStack || [], technicalSpecifications: draft.technicalSpecifications || null, technicalDeliverables: draft.technicalDeliverables || null };
    if (apiEnabled) {
      try { await apiRequest(`/api/requirements/${requirement.id}`, { method: 'PATCH', body: JSON.stringify(payload) }); await refreshFromApi(); notify('Requirement changes saved.'); }
      catch (error) { window.alert(error instanceof Error ? error.message : 'Requirement changes could not be saved.'); return; }
    } else {
      const count = Math.max(1, Number(draft.positions));
      if (count < 1 || (draft.positionsData || []).filter(position => position.status !== 'Open').length > count) { window.alert('Position count cannot be lower than positions already in progress.'); return; }
      let positionsData = [...(draft.positionsData || [])];
      while (positionsData.length < count) positionsData.push({ id: `pos-${Date.now()}-${positionsData.length}`, candidateName: '', status: 'Open', joiningDate: '', actualRateOrFee: 0, actualMarginPercent: 0 });
      while (positionsData.length > count) { const index = positionsData.map(position => position.status).lastIndexOf('Open'); if (index < 0) break; positionsData.splice(index, 1); }
      setRequirements(current => current.map(item => item.id === requirement.id ? { ...draft, positionsData, status: item.status === 'On Hold' ? 'On Hold' : (isStaffing ? deriveRequirementStatus(positionsData) : item.status) } : item));
      addAudit({ action: 'Requirement details and value updated', entityType: 'Requirement', recordId: requirement.reqCode, previousValue: JSON.stringify(requirement), newValue: JSON.stringify(draft) });
      notify('Requirement changes saved.');
    }
    setRequirementDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== requirement.id)));
  }

  async function updatePosition(requirement: Requirement, index: number, changes: Partial<PositionRecord>) {
    const before = requirement.positionsData?.[index];
    const positionsData = [...(requirement.positionsData || [])];
    if (!positionsData[index]) return;
    positionsData[index] = { ...positionsData[index], ...changes };
    if (apiEnabled) {
      const position = positionsData[index];
      const status = (changes.status === 'Dropped' ? 'Dropped' : position.status).replace(' ', '');
      try { await apiRequest(`/api/requirements/${requirement.id}/positions/${position.id}`, { method: 'PATCH', body: JSON.stringify({ status, candidateName: position.candidateName || null, joiningDate: position.joiningDate || null, actualRateOrFee: position.actualRateOrFee ?? null, actualMarginPercent: role === 'User' ? undefined : position.actualMarginPercent ?? null }) }); await refreshFromApi(); setPositionDrafts(previous => { const next = { ...previous }; delete next[position.id]; return next; }); notify('Position details saved.'); }
      catch (error) { window.alert(error instanceof Error ? error.message : 'Position update could not be saved.'); }
      return;
    }
    if (positionsData[index].status === 'Dropped') positionsData[index] = { ...positionsData[index], status: 'Open', candidateName: '', joiningDate: '', actualRateOrFee: 0, actualMarginPercent: 0 };
    const joined = positionsData.filter(position => position.status === 'Joined').length;
    const resolved = joined + positionsData.filter(position => position.status === 'Cancelled').length;
    const allFilled = joined > 0 && resolved === positionsData.length;
    const allDropped = joined === 0 && positionsData.every(position => position.status === 'Cancelled');
    const status = requirement.status === 'On Hold' ? 'On Hold' : allFilled ? 'Closed Won' : allDropped ? 'Closed Lost' : joined > 0 ? 'Partially Filled' : deriveRequirementStatus(positionsData);
    setRequirements(current => current.map(item => item.id === requirement.id ? { ...item, positionsData, status } : item));
    if (status !== requirement.status) {
      setMovingRequirementId(requirement.id);
      window.setTimeout(() => setMovingRequirementId(current => current === requirement.id ? '' : current), 220);
    }
    setPositionDrafts(previous => { const next = { ...previous }; delete next[positionsData[index].id]; return next; });
    addAudit({ action: changes.status === 'Dropped' ? 'Candidate dropped; position reopened' : 'Position fulfilment updated', entityType: 'Requirement', recordId: requirement.reqCode, previousValue: JSON.stringify(before), newValue: JSON.stringify(positionsData[index]) });
    notify('Position details saved.');
  }

  function editPosition(position: PositionRecord, changes: Partial<PositionRecord>) {
    setPositionDrafts(previous => ({ ...previous, [position.id]: { ...(previous[position.id] || position), ...changes } }));
  }

  const stakeholders = contacts.map(contact => {
    const rows = visibleRequirements.filter(requirement => requirement.raisedByContactId === contact.id);
    const requested = rows.reduce((sum, row) => sum + row.positions, 0);
    const joined = rows.reduce((sum, row) => sum + totals(row).joined, 0);
    return { contact, rows, requested, joined, potential: rows.reduce((sum, row) => sum + totals(row).potential, 0), realised: rows.reduce((sum, row) => sum + totals(row).realised, 0) };
  }).filter(row => row.rows.length > 0);

  const estimate = form.engagementType === 'Contract' ? Number(form.positions) * Number(form.monthlyBillRate) * Number(form.durationMonths)
    : form.engagementType === 'Permanent hire' ? Number(form.positions) * Number(form.feePerHire) : Number(form.projectValue);
  const revenueMetrics: Array<{ label: string; value: number; icon: typeof CircleDollarSign; tone: string }> = [
    { label: 'Potential Revenue', value: total.potential, icon: CircleDollarSign, tone: 'rose' },
    ...(role === 'User' ? [] : [{ label: 'Expected Bottom Line', value: total.expected, icon: BriefcaseBusiness, tone: 'blue' }]),
    { label: 'Realised Revenue', value: total.realised, icon: Clock3, tone: 'green' },
    ...(role === 'User' ? [] : [{ label: 'Realised Bottom Line', value: total.realisedBottomLine, icon: CircleDollarSign, tone: 'violet' }]),
  ];

  return <div className="requirements-page requirements-redesign">
    <PageTitle title="Requirements" sub="Manage role details, candidate submissions, interviews, offers and joining." action={<div className="requirements-page-actions">{canEdit && <button type="button" className="btn-ghost" onClick={() => setShowCsvImport(open => !open)}><FileSpreadsheet size={16}/>{showCsvImport ? 'Close CSV import' : 'Import CSV'}</button>}{canEdit && <button type="button" className="btn requirements-add-button" onClick={() => setShowCreateForm(open => !open)}><Plus size={17}/>{showCreateForm ? 'Close form' : 'Add Requirement'}</button>}</div>} />

    {showCsvImport && canEdit && <div className="mb-5"><RequirementCsvImport flow={activeFlow === 'Staffing' ? 'recruitment' : 'solutions'}/></div>}

    {activeFlow === 'Staffing' && <div className="requirements-metrics">
      {revenueMetrics.map(({ label, value, icon: Icon, tone }) => <div className={`requirements-metric requirements-metric-${tone}`} key={label}><span className="requirements-metric-icon"><Icon size={20}/></span><div><span className="requirements-metric-label">{label}</span><b>{money(value)}</b></div></div>)}
    </div>}

    {canEdit && showCreateForm && <details open className="card mb-5 p-5"><summary className="cursor-pointer font-semibold">+ Add a requirement</summary>
      <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={createRequirement}>
        <div className="md:col-span-2 space-y-2"><label className="block text-sm font-medium">Work type</label><FancySelect className="input w-full" value={form.requirementType} onChange={event=>setForm(current=>({...current,requirementType:event.target.value as typeof current.requirementType}))}>{activeFlow === 'Staffing' ? <option value="Staffing">Staffing &amp; recruitment</option> : <><option value="Business">Technology solution — business need</option><option value="Technical">Technology solution — technical scope</option></>}</FancySelect><p className="rounded-lg bg-slate-50 p-3 text-sm text-muted">Staffing creates a candidate pipeline for this client. A technology solution captures the client need here, then the qualified opportunity is managed in Tech solutions using the same account and stakeholder records.</p></div>
        <FancySelect className="input" required value={form.contactId} onChange={event => { const contact = contacts.find(item => item.id === event.target.value); setForm(current => ({ ...current, contactId: event.target.value, workLocation: contact?.location || current.workLocation })); }}><option value="">Stakeholder who raised it</option>{contacts.map(contact => <option key={contact.id} value={contact.id}>{contact.fullName} · {contact.account}</option>)}</FancySelect>
                <FancySelect aria-label="Team member bringing this requirement" className="input" required value={form.bdOwner} onChange={event => setForm(current => ({ ...current, bdOwner: event.target.value }))}><option value="">Choose who brought in this requirement</option>{Array.from(new Set([userName, ...users.filter(user => user.isActive && (user.role === 'User' || user.role === 'BD Lead')).map(user => user.name)].filter(Boolean))).map(name => <option key={name} value={name}>{name}{name === userName ? ' (you)' : ''}</option>)}</FancySelect>
        <FancySelect aria-label="Source meeting (optional)" className="input" value={form.meetingId} onChange={event => setForm(current => ({ ...current, meetingId: event.target.value }))}><option value="">Source meeting (optional)</option>{meetings.filter(meeting=>!form.contactId||meeting.contactIds.includes(form.contactId)).map(meeting => <option key={meeting.id} value={meeting.id}>{meeting.date} · {meeting.meetingLevel} · {contacts.find(contact => meeting.contactIds.includes(contact.id))?.fullName || 'Stakeholder'}</option>)}</FancySelect>
        <input className="input" required placeholder={form.requirementType === 'Staffing' ? 'Role title' : 'Requirement or solution title'} value={form.roleTitle} onChange={event => setForm(current => ({ ...current, roleTitle: event.target.value }))} />
        <input className="input" placeholder={form.requirementType === 'Staffing' ? 'Key skills' : 'Skills or focus areas'} value={form.keySkills} onChange={event => setForm(current => ({ ...current, keySkills: event.target.value }))} />
        {form.requirementType === 'Staffing' && <input className="input" required type="number" min="1" placeholder="Positions requested" value={form.positions} onChange={event => setForm(current => ({ ...current, positions: event.target.value }))} />}
        {form.requirementType === 'Staffing' && <input className="input" placeholder="Experience range" value={form.experienceRange} onChange={event => setForm(current => ({ ...current, experienceRange: event.target.value }))} />}
        {form.requirementType === 'Staffing' && <FancySelect className="input" value={form.engagementType} onChange={event => { const engagementType = event.target.value as EngagementType; setForm(current => ({ ...current, engagementType, expectedMarginPercent: marginDefaults[engagementType] || current.expectedMarginPercent })); setMarginTouched(false); }}>{engagementTypes.map(type => <option key={type}>{type}</option>)}</FancySelect>}
        <input className="input" placeholder="Work location" value={form.workLocation} onChange={event => setForm(current => ({ ...current, workLocation: event.target.value }))} />
        {form.requirementType === 'Staffing' && form.engagementType === 'Contract' && <><input className="input" type="number" min="0" placeholder="Monthly bill rate (INR)" value={form.monthlyBillRate} onChange={event => setForm(current => ({ ...current, monthlyBillRate: event.target.value }))} /><input className="input" type="number" min="1" placeholder="Contract duration (months)" value={form.durationMonths} onChange={event => setForm(current => ({ ...current, durationMonths: event.target.value }))} /></>}
        {form.requirementType === 'Staffing' && form.engagementType === 'Permanent hire' && <input className="input" type="number" min="0" placeholder="Fee per hire (INR)" value={form.feePerHire} onChange={event => setForm(current => ({ ...current, feePerHire: event.target.value }))} />}
        {form.requirementType === 'Staffing' && form.engagementType === 'Project/RPO' && <input className="input" type="number" min="0" placeholder="Total project value (INR)" value={form.projectValue} onChange={event => setForm(current => ({ ...current, projectValue: event.target.value }))} />}
        {form.requirementType !== 'Staffing' && <><textarea className="input md:col-span-2" placeholder="Business needs" value={form.businessNeeds} onChange={event=>setForm(current=>({...current,businessNeeds:event.target.value}))}/><textarea className="input md:col-span-2" placeholder="Commercial expectations (optional)" value={form.commercialExpectations} onChange={event=>setForm(current=>({...current,commercialExpectations:event.target.value}))}/></>}
        {form.requirementType === 'Technical' && <><input className="input md:col-span-2" placeholder="Technology stack (comma separated)" value={form.technicalStack} onChange={event=>setForm(current=>({...current,technicalStack:event.target.value}))}/><textarea className="input md:col-span-2" placeholder="Technical specifications" value={form.technicalSpecifications} onChange={event=>setForm(current=>({...current,technicalSpecifications:event.target.value}))}/><textarea className="input md:col-span-2" placeholder="Technical deliverables" value={form.technicalDeliverables} onChange={event=>setForm(current=>({...current,technicalDeliverables:event.target.value}))}/></>}
        {form.requirementType === 'Staffing' && (role === 'User' ? <p className="rounded-lg bg-slate-50 p-3 text-sm text-muted">The administrator’s {form.engagementType.toLowerCase()} margin default will be applied.</p> : <input className="input" type="number" min="0" max="100" placeholder="Expected margin %" value={form.expectedMarginPercent} onChange={event => { setMarginTouched(true); setForm(current => ({ ...current, expectedMarginPercent: event.target.value })); }} />)}
        <textarea className="input md:col-span-2" maxLength={250} placeholder="Requirement summary (max 250 characters)" value={form.summary} onChange={event => setForm(current => ({ ...current, summary: event.target.value }))} />
        {form.requirementType === 'Staffing' && <div className="md:col-span-2 rounded-lg bg-slate-50 p-3 text-sm text-muted">Potential revenue estimate: <b>{money(estimate)}</b>. Amounts are indicative and shown in INR.</div>}
        <button className="btn md:col-span-2">Save requirement</button>
      </form>
    </details>}

    <section className="requirements-browser">
      <div className="requirements-browser-toolbar">
        <div className="requirements-status-tabs">{statusTabs.map(tab => <button type="button" key={tab.label} className={statusTab === tab.label ? 'is-active' : ''} onClick={() => setStatusTab(tab.label)}>{tab.label} <span>{tab.count}</span></button>)}</div>
        <div className="requirements-controls"><label className="requirements-search"><Search size={17}/><input value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Search requirements..." aria-label="Search requirements" /></label><div className="requirements-filter-wrap"><button type="button" className={`btn-ghost ${filtersOpen ? 'is-open' : ''}`} onClick={() => setFiltersOpen(open => !open)}><Filter size={16}/> Filter <ChevronDown size={14}/></button>{filtersOpen && <div className="requirements-filter-popover"><label>Company<FancySelect className="input" value={accountFilter} onChange={event => setAccountFilter(event.target.value)}><option value="">All companies</option>{accountsForFilter.map(value => <option key={value}>{value}</option>)}</FancySelect></label><label>Owner<FancySelect className="input" value={ownerFilter} onChange={event => setOwnerFilter(event.target.value)}><option value="">All owners</option>{ownersForFilter.map(value => <option key={value}>{value}</option>)}</FancySelect></label><button type="button" className="requirements-clear-filter" onClick={() => { setAccountFilter(''); setOwnerFilter(''); }}>Clear filters</button></div>}</div><label className="requirements-sort"><span className="sr-only">Sort requirements</span><FancySelect className="input" value={sortOrder} onChange={event => setSortOrder(event.target.value)}><option value="newest">Newest First</option><option value="oldest">Oldest First</option><option value="title">Title A–Z</option><option value="value">Highest Value</option></FancySelect><ChevronDown size={14}/></label></div>
      </div>
      <div className="requirements-table-wrap"><div className="requirements-table-head"><span>Title &amp; Details</span><span>Profiles Shared</span><span>Interviews</span><span>Offer Made</span><span>Status</span><span>Actions</span></div>
      <div className="requirements-list">{filteredRequirements.map(requirement => {
        const summary = totals(requirement);
        const cycles = cycleSummaries.filter(cycle => cycle.requirementId === requirement.id);
        const profilesShared = cycles.length || (requirement.positionsData || []).filter(position => position.candidateName || position.status !== 'Open').length;
        const interviewCount = cycles.filter(cycle => /interview|\bl[123]\b/i.test(cycle.stage) || cycle.history?.some(item => /interview|\bl[123]\b/i.test(item.stage))).length || (requirement.positionsData || []).filter(position => ['Interviewing', 'Offered', 'Joined'].includes(position.status)).length;
        const offersCount = cycles.filter(cycle => /offer|selected|onboarded/i.test(`${cycle.stage} ${cycle.status}`)).length || (requirement.positionsData || []).filter(position => ['Offered', 'Joined'].includes(position.status)).length;
        const statusClass = ['Closed Won', 'Hired'].includes(requirement.status) ? 'hired' : ['Closed Lost', 'Closed'].includes(requirement.status) ? 'closed' : requirement.status === 'New' ? 'new' : 'progress';
        return <article className={`requirements-table-row ${movingRequirementId === requirement.id ? 'stage-moved' : ''}`} key={requirement.id}>
          <button className="requirements-title-cell" onClick={() => setExpanded(requirement.id)}><span className="requirements-row-icon"><BriefcaseBusiness size={20}/></span><span className="requirements-title-copy"><b>{requirement.roleTitle}</b><span>{requirement.reqCode} / {requirement.account}</span><span className="requirements-detail-tags">{requirement.workLocation && <i><MapPin size={12}/>{requirement.workLocation}</i>}{requirement.experienceRange && <i><BriefcaseBusiness size={12}/>{requirement.experienceRange}</i>}{requirement.keySkills && <i><Tag size={12}/>{requirement.keySkills}</i>}</span><small>Posted by: {requirement.bdOwner || requirement.raisedBy}{requirement.dateReceived ? ` | ${formatDate(requirement.dateReceived)}` : ''}</small></span></button>
          <div className="requirements-data-cell"><b>{profilesShared} <UsersRound size={16}/></b><button type="button" onClick={() => setExpanded(requirement.id)}>View candidates <ArrowRight size={13}/></button></div>
          <div className="requirements-data-cell"><b><CalendarDays size={16}/>{interviewCount}</b><span>{interviewCount ? 'Scheduled / completed' : 'No interviews yet'}</span></div>
          <div className="requirements-data-cell"><b><FileSpreadsheet size={16}/>{offersCount}</b><span>{offersCount ? 'Offer activity' : 'No offers yet'}</span></div>
          <div className="requirements-status-cell"><span className={`requirements-status-pill ${statusClass}`}>{requirement.status === 'Closed Won' ? 'Hired' : requirement.status === 'Closed Lost' ? 'Closed' : requirement.status === 'New' ? 'New' : requirement.status}</span>{canApproveStatus && <FancySelect aria-label={`Put ${requirement.reqCode} on hold or resume`} className="input requirement-status" value={requirement.status === 'On Hold' ? 'On Hold' : 'Resume'} onChange={event => changeRequirementStatus(requirement, event.target.value)}><option value="Resume">{requirement.status === 'On Hold' ? 'Resume to derived stage' : `Stage: ${requirement.status}`}</option>{requirement.status !== 'On Hold' && <option value="On Hold">Put on hold</option>}</FancySelect>}</div>
          <div className="requirements-actions-cell"><button type="button" className="requirements-more-button" aria-label={`View ${requirement.reqCode} details`} onClick={() => setExpanded(requirement.id)}><MoreVertical size={19}/></button></div>
          {expanded === requirement.id && createPortal(<div className="requirement-detail-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setExpanded(''); }}><section className="requirement-detail-panel" role="dialog" aria-modal="true" aria-label={`Requirement ${requirement.reqCode}`}><div className="requirement-detail-heading"><div><div className="import-eyebrow">{requirement.reqCode} · {requirement.account}</div><h2>{requirement.roleTitle}</h2><p>{requirement.positions} positions · {requirement.workLocation} · Raised by {requirement.raisedBy}</p></div><button className="icon-button" aria-label="Close requirement details" onClick={() => setExpanded('')}>×</button></div><div className="mt-4 space-y-4"><div className="grid grid-cols-2 gap-3 text-sm">{role !== 'User' && <span>Expected bottom line <b>{money(summary.expectedBottomLine)}</b></span>}<span>Realised revenue <b>{money(summary.realised)}</b></span>{role !== 'User' && <span>Realised bottom line <b>{money(summary.realisedBottomLine)}</b></span>}<span>Source meeting <b>{activities.find(activity => activity.id === requirement.sourceMeeting)?.meetingLevel || requirement.sourceMeeting}</b></span></div>
            {canEdit && <><button type="button" className="btn-ghost" onClick={() => editRequirement(requirement)}>{requirementDrafts[requirement.id] ? 'Cancel requirement edit' : 'Edit requirement and value'}</button>{requirementDrafts[requirement.id] && (() => { const draft = requirementDrafts[requirement.id]; return <div className="grid gap-2 rounded-xl border bg-slate-50 p-3 sm:grid-cols-2"><input className="input" aria-label="Role title" value={draft.roleTitle} onChange={event => changeRequirementDraft(requirement, { roleTitle: event.target.value })} /><input className="input" aria-label="Key skills" value={draft.keySkills} placeholder="Key skills" onChange={event => changeRequirementDraft(requirement, { keySkills: event.target.value })} />{(draft.requirementType || 'Staffing') === 'Staffing' && <><input className="input" type="number" min="1" aria-label="Positions requested" value={draft.positions} onChange={event => changeRequirementDraft(requirement, { positions: Number(event.target.value) })} /><input className="input" aria-label="Experience range" value={draft.experienceRange} placeholder="Experience range" onChange={event => changeRequirementDraft(requirement, { experienceRange: event.target.value })} /><input className="input" aria-label="Work location" value={draft.workLocation} placeholder="Work location" onChange={event => changeRequirementDraft(requirement, { workLocation: event.target.value })} />{draft.engagementType === 'Contract' && <><input className="input" type="number" min="0.01" aria-label="Monthly bill rate in INR" value={draft.monthlyBillRate} onChange={event => changeRequirementDraft(requirement, { monthlyBillRate: Number(event.target.value) })} /><input className="input" type="number" min="1" aria-label="Contract duration in months" value={draft.durationMonths} onChange={event => changeRequirementDraft(requirement, { durationMonths: Number(event.target.value) })} /></>}{draft.engagementType === 'Permanent hire' && <input className="input" type="number" min="0.01" aria-label="Fee per hire in INR" value={draft.feePerHire} onChange={event => changeRequirementDraft(requirement, { feePerHire: Number(event.target.value) })} />}{draft.engagementType === 'Project/RPO' && <input className="input" type="number" min="0.01" aria-label="Total project value in INR" value={draft.projectValue} onChange={event => changeRequirementDraft(requirement, { projectValue: Number(event.target.value) })} />}{role !== 'User' && <input className="input" type="number" min="0" max="100" aria-label="Expected margin percent" value={draft.expectedMarginPercent} onChange={event => changeRequirementDraft(requirement, { expectedMarginPercent: Number(event.target.value) })} />}</>}{draft.requirementType === 'Business' && <><textarea className="input sm:col-span-2" aria-label="Business needs" placeholder="Business needs" value={draft.businessNeeds || ''} onChange={event => changeRequirementDraft(requirement, { businessNeeds: event.target.value })} /><textarea className="input sm:col-span-2" aria-label="Commercial expectations" placeholder="Commercial expectations" value={draft.commercialExpectations || ''} onChange={event => changeRequirementDraft(requirement, { commercialExpectations: event.target.value })} /></>}{draft.requirementType === 'Technical' && <><input className="input sm:col-span-2" aria-label="Technology stack" placeholder="Technology stack, comma separated" value={(draft.technicalStack || []).join(', ')} onChange={event => changeRequirementDraft(requirement, { technicalStack: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })} /><textarea className="input sm:col-span-2" aria-label="Technical specifications" placeholder="Technical specifications" value={draft.technicalSpecifications || ''} onChange={event => changeRequirementDraft(requirement, { technicalSpecifications: event.target.value })} /><textarea className="input sm:col-span-2" aria-label="Technical deliverables" placeholder="Technical deliverables" value={draft.technicalDeliverables || ''} onChange={event => changeRequirementDraft(requirement, { technicalDeliverables: event.target.value })} /></> }<textarea className="input sm:col-span-2" maxLength={250} aria-label="Requirement summary" value={draft.summary} onChange={event => changeRequirementDraft(requirement, { summary: event.target.value })} /><button className="btn sm:col-span-2" type="button" onClick={() => void saveRequirement(requirement)}>Save requirement changes</button></div>; })()}</>}
            <div className="space-y-2">{(requirement.positionsData || []).map((position, index) => { const edit = positionDrafts[position.id] || position; return <div className="rounded-lg border p-2" key={position.id}><div className="text-xs font-semibold">Position {index + 1} · {edit.status}</div>{canEdit && <div className="mt-2 grid grid-cols-2 gap-2"><input className="input" placeholder="Candidate" value={edit.candidateName} onChange={event => editPosition(position, { candidateName: event.target.value })} /><FancySelect className="input" value={edit.status} onChange={event => editPosition(position, { status: event.target.value as PositionStatus })}>{positionStatuses.map(value => <option key={value}>{value}</option>)}</FancySelect>{edit.status === 'Joined' && <><input className="input" type="date" aria-label="Joining date" value={edit.joiningDate} onChange={event => editPosition(position, { joiningDate: event.target.value })} /><input className="input" type="number" min="0" aria-label="Actual rate or fee in INR" placeholder="Actual rate / fee (INR)" value={edit.actualRateOrFee || ''} onChange={event => editPosition(position, { actualRateOrFee: Number(event.target.value) })} />{role !== 'User' && <input className="input col-span-2" type="number" min="0" max="100" aria-label="Actual margin percent" placeholder="Actual margin %" value={edit.actualMarginPercent || ''} onChange={event => editPosition(position, { actualMarginPercent: Number(event.target.value) })} />}</>}<button className="btn col-span-2" disabled={!positionDrafts[position.id]} onClick={() => updatePosition(requirement, index, edit)}>Save position details</button></div>}</div>; })}</div>
            {requirement.requirementType === 'Staffing' && <RequirementCandidates requirementId={requirement.id}/>}
          </div></section></div>, document.body)}
        </article>;
      })}{filteredRequirements.length === 0 && <div className="requirement-empty"><Inbox size={32} aria-hidden="true"/><span>No requirements match these filters.</span></div>}</div></div>
    </section>

    {activeFlow === 'Staffing' && <section className="requirement-table-section"><div className="requirement-table-heading"><div><div className="import-eyebrow">STAKEHOLDER SCORECARD</div><h2>Requirement value and fulfilment</h2></div></div><div className="card overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted border-b"><th className="p-3">Stakeholder</th><th className="p-3">Account</th><th className="p-3">Potential revenue</th><th className="p-3">Positions</th><th className="p-3">Joined</th><th className="p-3">Fill rate</th><th className="p-3">Realised revenue</th></tr></thead><tbody>{stakeholders.map(row => <tr className="border-b" key={row.contact.id}><td className="p-3 font-semibold">{row.contact.fullName}</td><td className="p-3">{row.contact.account}</td><td className="p-3">{money(row.potential)}</td><td className="p-3">{row.requested}</td><td className="p-3">{row.joined}</td><td className="p-3">{row.requested ? Math.round(row.joined / row.requested * 100) : 0}%</td><td className="p-3">{money(row.realised)}</td></tr>)}</tbody></table></div><p className="mt-2 text-xs text-muted">This demo stores these entries in this browser only. Margin defaults, currency rules, and annual targets still need BD approval.</p></section>}
  </div>;
}
