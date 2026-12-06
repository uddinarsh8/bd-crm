import { FancySelect } from '../components/FancySelect';
import { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { LoadingTableRows, PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import { INTERACTION_TYPES, OUTCOMES } from '../types';
import { apiDownload, apiEnabled, apiRequest } from '../utils/api';
import { downloadCsv } from '../utils/csv';
import FollowUpsPage from './FollowUpsPage';
import MeetingsPage from './MeetingsPage';
import { accountMatchesFlow, techSolutionAccountNames, type BusinessFlow } from '../utils/businessFlow';
import BusinessFlowSwitch from '../components/BusinessFlowSwitch';

const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const levelOrder = ['Mapped', 'Contacted', 'Connected', 'L1', 'L2', 'L3', 'Requirement'];

function ActivityLog() {
  const { activities, setActivities, contacts, setContacts, tasks, setTasks, requirements, accounts, canEdit, userName, role, users, addAudit, refreshFromApi, lookups, notify, dataLoading } = useApp();
  const activityTypes = lookups.ActivityType?.length ? lookups.ActivityType : INTERACTION_TYPES;
  const [query] = useSearchParams();
  const flow: BusinessFlow = query.get('flow') === 'solutions' ? 'solutions' : 'recruitment';
  const solutionAccounts = techSolutionAccountNames(accounts, requirements);
  const activityOutcomes = lookups.ActivityOutcome?.length ? lookups.ActivityOutcome : OUTCOMES;
  const initialEdit = activities.find(activity => activity.id === query.get('edit'));
  const [editingId, setEditingId] = useState(initialEdit?.id || '');
  const [editingOriginal, setEditingOriginal] = useState(initialEdit || null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [companyFilter, setCompanyFilter] = useState('');
  const [contactFilter, setContactFilter] = useState('');
  const [sortBy, setSortBy] = useState<'newest'|'activities'|'time'>('newest');
  const [deleteTarget, setDeleteTarget] = useState<typeof activities[number] | null>(null);
  const currentUserId = users.find(item => item.name === userName)?.id || sessionStorage.getItem('bdcrm-api-user-id') || '';
  const activityAssignees = users.filter(item=>item.isActive&&(role!=='User'||item.id===currentUserId));
  if (currentUserId && !activityAssignees.some(item=>item.id===currentUserId)) activityAssignees.push({id:currentUserId,name:userName,email:'',role,isActive:true});
  const [form, setForm] = useState({ contactId: initialEdit?.contactIds[0] || query.get('contact') || contacts[0]?.id || '', date: initialEdit?.date || query.get('date') || today(), time: initialEdit?.time || '09:00', durationMinutes: initialEdit?.durationMinutes?.toString() || '', type: initialEdit?.type || query.get('type') || 'Call', outcome: initialEdit?.outcome || 'Connected', meetingLevel: initialEdit?.meetingLevel || '', attendees: initialEdit?.attendees || '', summary: initialEdit?.summary || '', nextAction: initialEdit?.nextAction || '', nextActionDue: initialEdit?.nextActionDue || today(), assignedToId: initialEdit?.assignedToId || currentUserId, status: initialEdit?.status || 'Completed' as 'Scheduled'|'Completed'|'Cancelled' });
  const formal = form.type === 'Meeting (formal)';
  const permittedContacts = contacts.filter(contact => (role !== 'User' || contact.bdOwner === userName) && accountMatchesFlow(contact.account, flow, solutionAccounts, requirements));
  const permittedIds = new Set(permittedContacts.map(contact => contact.id));
  const formContact = permittedContacts.find(contact => contact.id === form.contactId);
  const formAttendeeNames = [...new Set(form.attendees.split(',').map(name=>name.trim().toLowerCase()).filter(Boolean))];
  const formAttendeeContacts = formAttendeeNames.map(name=>permittedContacts.find(contact=>contact.accountId===formContact?.accountId&&contact.fullName.toLowerCase()===name)).filter((contact):contact is typeof permittedContacts[number]=>Boolean(contact));
  const nextActionRequired = [formContact,...formAttendeeContacts].some(contact=>contact && contact.relationshipStatus!=='Parked');
  const companyName = (activity: typeof activities[number]) => activity.account || contacts.find(contact=>activity.contactIds.includes(contact.id))?.account || '';
  const companies = [...new Set(permittedContacts.map(contact=>contact.account).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const clientsForCompany = permittedContacts.filter(contact=>!companyFilter||contact.account===companyFilter);
  const visibleActivities = useMemo(() => {
    const filtered = activities.filter(activity => activity.contactIds.some(id => permittedIds.has(id)) && accountMatchesFlow(companyName(activity), flow, solutionAccounts, requirements))
      .filter(activity => (!typeFilter || activity.type === typeFilter)
        && (!companyFilter || companyName(activity) === companyFilter)
        && (!contactFilter || activity.contactIds.includes(contactFilter))
        && `${activity.type} ${activity.outcome} ${activity.summary} ${activity.loggedBy} ${activity.assignedTo||''} ${activity.attendees||''} ${activity.nextAction||''} ${companyName(activity)} ${activity.contactIds.map(id => contacts.find(contact => contact.id === id)?.fullName || '').join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
    const clientActivityCounts = new Map<string,number>();
    const clientTime = new Map<string,number>();
    for(const activity of filtered) for(const id of new Set(activity.contactIds.filter(contactId=>permittedIds.has(contactId)))) {
      clientActivityCounts.set(id,(clientActivityCounts.get(id)||0)+1);
      clientTime.set(id,(clientTime.get(id)||0)+(activity.durationMinutes||0));
    }
    return filtered.sort((a,b)=>{
      if(sortBy==='activities'||sortBy==='time'){
        const idsA=a.contactIds.filter(id=>permittedIds.has(id)); const idsB=b.contactIds.filter(id=>permittedIds.has(id));
        const score=(ids:string[],map:Map<string,number>)=>Math.max(0,...ids.map(id=>map.get(id)||0));
        const difference=sortBy==='activities'?score(idsB,clientActivityCounts)-score(idsA,clientActivityCounts):score(idsB,clientTime)-score(idsA,clientTime);
        if(difference)return difference;
      }
      return `${b.date}T${b.time||'00:00'}`.localeCompare(`${a.date}T${a.time||'00:00'}`);
    });
  }, [activities, permittedContacts, contacts, typeFilter, companyFilter, contactFilter, search, sortBy, flow, solutionAccounts, requirements]);
  const engagementSummary = useMemo(()=>{
    const totals=new Map<string,{name:string;company:string;activities:number;minutes:number}>();
    for(const activity of visibleActivities) for(const id of new Set(activity.contactIds.filter(contactId=>permittedIds.has(contactId)))) {
      const contact=contacts.find(item=>item.id===id); if(!contact)continue;
      const current=totals.get(id)||{name:contact.fullName,company:contact.account,activities:0,minutes:0};
      current.activities+=1; current.minutes+=activity.durationMinutes||0; totals.set(id,current);
    }
    const clients=[...totals.values()];
    return {minutes:visibleActivities.reduce((sum,item)=>sum+(item.durationMinutes||0),0),mostActive:[...clients].sort((a,b)=>b.activities-a.activities)[0],mostTime:[...clients].sort((a,b)=>b.minutes-a.minutes)[0]};
  },[visibleActivities,contacts,permittedContacts]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (form.summary.trim().length > 250) { notify('Keep the discussion summary under 250 characters.', 'error'); return; }
    if (formal && (!form.meetingLevel || !form.attendees.trim())) { notify('Add the meeting level and at least one attendee for a formal meeting.', 'error'); return; }
    if (nextActionRequired && !form.nextAction.trim()) { notify('Add a next step for this active stakeholder, or mark the stakeholder Parked.', 'error'); return; }
    if (nextActionRequired && !form.nextActionDue) { notify('Choose a due date for the next step.', 'error'); return; }
    const contact = contacts.find(item => item.id === form.contactId);
    if (!contact || !permittedIds.has(contact.id)) { notify('Choose a stakeholder from your permitted portfolio.', 'error'); return; }
    const attendeeNames = [...new Set(form.attendees.split(',').map(name=>name.trim()).filter(Boolean))];
    const attendeeContacts = attendeeNames.map(name=>permittedContacts.find(item=>item.accountId===contact.accountId&&item.fullName.toLowerCase()===name.toLowerCase())).filter((item):item is typeof contact=>Boolean(item));
    const structuredParticipants = attendeeNames.map(name=>{const stakeholder=permittedContacts.find(item=>item.accountId===contact.accountId&&item.fullName.toLowerCase()===name.toLowerCase());const employee=users.find(item=>item.isActive&&item.name.toLowerCase()===name.toLowerCase());return stakeholder?{contactId:stakeholder.id,participantType:'Client attendee'}:employee?{userId:employee.id,participantType:'CRM attendee'}:{name,participantType:'External attendee'};});
    const activity = { id: editingId || `a-${Date.now()}`, date: form.date, time: form.time, durationMinutes: Number(form.durationMinutes)||undefined, accountId:contact.accountId, account:contact.account, contactIds: [...new Set([contact.id,...attendeeContacts.map(item=>item.id)])], type: form.type, outcome: form.outcome, meetingLevel: form.meetingLevel || undefined, attendees: form.attendees.trim() || undefined, summary: form.summary.trim(), nextAction: form.nextAction.trim() || undefined, nextActionDue: form.nextActionDue || undefined, assignedToId:form.assignedToId, assignedTo:users.find(item=>item.id===form.assignedToId)?.name||userName,status:form.status, nextActionOwner: editingId ? editingOriginal?.nextActionOwner : userName, loggedBy: editingId ? editingOriginal?.loggedBy || userName : userName };
    if (apiEnabled) {
      try {
        const body = { occurredAt: `${form.date}T${form.time}:00+05:30`, durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : null, type: form.type, outcome: form.outcome, meetingLevel: form.meetingLevel || null, attendees: form.attendees.trim() || null, participants: structuredParticipants, summary: form.summary.trim(), nextAction: form.nextAction.trim() || null, nextActionDueAt: form.nextAction.trim() ? `${form.nextActionDue}T09:00:00+05:30` : null, nextActionOwnerId: null, assignedToId:form.assignedToId||null, status:form.status };
        if(editingId) await apiRequest(`/api/activities/${editingId}`,{method:'PATCH',body:JSON.stringify(body)});
        else await apiRequest('/api/activities', { method: 'POST', body: JSON.stringify({ ...body, contactId: contact.id, contactIds: attendeeContacts.map(item=>item.id) }) });
        await refreshFromApi(); notify(editingId?'Activity updated.':'Activity saved.'); setEditingId(''); setEditingOriginal(null);
        setForm(current => ({ ...current, date: today(), time:'09:00',durationMinutes:'',summary: '', attendees: '', nextAction: '', nextActionDue: today() }));
      } catch (error) { notify(error instanceof Error ? error.message : 'Activity could not be saved.', 'error'); }
      return;
    }
    if (editingId) setActivities(current => current.map(item => item.id === editingId ? activity : item));
    else setActivities(current => [activity, ...current]);
    const oldStageIndex = levelOrder.indexOf(contact.highestStage);
    const nextStage = form.meetingLevel || (form.outcome === 'Connected' ? 'Connected' : 'Contacted');
    const stage = levelOrder.indexOf(nextStage) > oldStageIndex ? nextStage : contact.highestStage;
    setContacts(current => current.map(item => item.id === contact.id ? { ...item, lastContact: form.date, lastDiscussionTopic: form.summary.trim(), nextAction: form.nextAction.trim(), nextFollowUp: form.nextActionDue, highestStage: stage as typeof item.highestStage, updatedAt: today() } : item));
    if (editingId) setTasks(current => {
      const index = current.findIndex(task => task.contactId === contact.id && task.title === editingOriginal?.nextAction && task.owner === (editingOriginal?.nextActionOwner || editingOriginal?.loggedBy));
      if (index < 0) return form.nextAction.trim() ? [{ id: `t-${Date.now()}`, contactId: contact.id, title: form.nextAction.trim(), owner: userName, dueDate: form.nextActionDue || today(), status: 'Pending' }, ...current] : current;
      if (!form.nextAction.trim()) return current.filter((_, taskIndex) => taskIndex !== index);
      return current.map((task, taskIndex) => taskIndex === index ? { ...task, title: form.nextAction.trim(), dueDate: form.nextActionDue || today() } : task);
    });
    else if (form.nextAction.trim()) setTasks(current => [{ id: `t-${Date.now()}`, contactId: contact.id, title: form.nextAction.trim(), owner: userName, dueDate: form.nextActionDue || today(), status: 'Pending' }, ...current]);
    addAudit({ action: editingId ? 'Activity updated' : 'Activity logged', entityType: 'Activity', recordId: activity.id, newValue: JSON.stringify({ contact: contact.fullName, type: activity.type, outcome: activity.outcome, meetingLevel: activity.meetingLevel }) });
    notify(editingId ? 'Activity changes saved.' : 'Activity saved.'); setEditingId(''); setEditingOriginal(null);
    setForm(current => ({ ...current, date: today(), summary: '', attendees: '', nextAction: '', nextActionDue: today() }));
  }

  function editActivity(activity: typeof activities[number]) { setEditingId(activity.id); setEditingOriginal(activity); setForm({ contactId: activity.contactIds[0] || '', date: activity.date, time:activity.time||'09:00',durationMinutes:activity.durationMinutes?.toString()||'',type: activity.type, outcome: activity.outcome || 'Connected', meetingLevel: activity.meetingLevel || '', attendees: activity.attendees || '', summary: activity.summary, nextAction: activity.nextAction || '', nextActionDue: activity.nextActionDue || today(), assignedToId:activity.assignedToId||currentUserId, status:activity.status||'Completed' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  function deleteActivity(activity: typeof activities[number]) {
    if (requirements.some(requirement => requirement.sourceMeeting === activity.id)) { notify('This meeting is the source for a requirement and cannot be deleted.', 'error'); return; }
    setDeleteTarget(activity);
  }
  async function confirmDeleteActivity() {
    if (!deleteTarget) return;
    if(apiEnabled){try{await apiRequest(`/api/activities/${deleteTarget.id}`,{method:'DELETE'});await refreshFromApi();notify('Activity deleted.')}catch(error){notify(error instanceof Error?error.message:'Activity could not be deleted.','error');return}setDeleteTarget(null);return;}
    setActivities(current => current.filter(item => item.id !== deleteTarget.id)); addAudit({ action: 'Activity deleted', entityType: 'Activity', recordId: deleteTarget.id, previousValue: JSON.stringify({ date: deleteTarget.date, type: deleteTarget.type, summary: deleteTarget.summary }) }); notify('Activity deleted.');
    if (editingId === deleteTarget.id) { setEditingId(''); setEditingOriginal(null); }
    setDeleteTarget(null);
  }

  function exportActivities() {
    if (apiEnabled) { void apiDownload('/api/exports/activities.csv', 'bd-crm-activities.csv').then(() => notify('Activity export downloaded.')).catch(error => notify(error instanceof Error ? error.message : 'Export could not be downloaded.', 'error')); return; }
    if (downloadCsv('bd-crm-activities.csv', visibleActivities.map(item => ({ Date: item.date, Contacts: item.contactIds.map(id => contacts.find(contact => contact.id === id)?.fullName).filter(Boolean).join(', '), Type: item.type, Outcome: item.outcome, Level: item.meetingLevel, Summary: item.summary, NextAction: item.nextAction, LoggedBy: item.loggedBy })))) notify(`Exported ${visibleActivities.length} activities.`);
  }
  return <div><PageTitle title={flow === 'solutions' ? 'Tech solutions activities' : 'Recruitment activities'} sub="Log conversations, meeting levels, outcomes, and the next action for this client workstream." action={<button className="btn-ghost" onClick={exportActivities}>Export CSV</button>} />
    <div className="mb-3 space-y-3"><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5"><input className="input" aria-label="Search activities, clients, or companies" placeholder="Search activities, clients, companies..." value={search} onChange={event => setSearch(event.target.value)} /><FancySelect className="input" aria-label="Filter by company" value={companyFilter} onChange={event=>{setCompanyFilter(event.target.value);setContactFilter('')}}><option value="">All companies</option>{companies.map(company=><option key={company}>{company}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter by client" value={contactFilter} onChange={event=>setContactFilter(event.target.value)}><option value="">All clients</option>{clientsForCompany.map(contact=><option key={contact.id} value={contact.id}>{contact.fullName}</option>)}</FancySelect><FancySelect className="input" aria-label="Filter by interaction type" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="">All interaction types</option>{activityTypes.map(type => <option key={type}>{type}</option>)}</FancySelect><FancySelect className="input" aria-label="Sort client engagement" value={sortBy} onChange={event=>setSortBy(event.target.value as typeof sortBy)}><option value="newest">Newest activity</option><option value="activities">Most active client</option><option value="time">Most time spent on a client</option></FancySelect></div><div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted"><span>{visibleActivities.length} {visibleActivities.length === 1 ? 'activity' : 'activities'} shown</span><span>{engagementSummary.minutes} minutes logged in these results</span><span>Most active client: <strong className="text-[#0f1b3d]">{engagementSummary.mostActive?`${engagementSummary.mostActive.name} · ${engagementSummary.mostActive.activities} activities`:'—'}</strong></span><span>Most time spent on a client: <strong className="text-[#0f1b3d]">{engagementSummary.mostTime?`${engagementSummary.mostTime.name} · ${engagementSummary.mostTime.minutes} min`:'—'}</strong></span></div></div>
    <div className="grid gap-4 lg:grid-cols-5"><div className="card overflow-x-auto lg:col-span-3"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted"><th className="p-3">Date / time</th><th className="p-3">Company</th><th className="p-3">Client</th><th className="p-3">Type</th><th className="p-3">Outcome</th><th className="p-3">Level</th><th className="p-3">Duration</th><th className="p-3">Summary</th><th className="p-3">Assigned / logged by</th>{canEdit && <th className="p-3">Actions</th>}</tr></thead><tbody>{dataLoading ? <LoadingTableRows columns={canEdit ? 10 : 9}/> : visibleActivities.map(activity => <tr key={activity.id} className="border-b"><td className="p-3">{activity.date}<small className="block">{activity.time||'—'}</small></td><td className="p-3">{activity.account||contacts.find(contact=>activity.contactIds.includes(contact.id))?.account||'—'}</td><td className="p-3">{activity.contactIds.map(id => contacts.find(contact => contact.id === id)?.fullName).filter(Boolean).join(', ')}</td><td className="p-3">{activity.type}</td><td className="p-3">{activity.outcome}</td><td className="p-3">{activity.meetingLevel || '—'}</td><td className="p-3">{activity.durationMinutes?`${activity.durationMinutes} min`:'—'}</td><td className="p-3">{activity.summary}</td><td className="p-3">{activity.assignedTo||activity.loggedBy}</td>{canEdit && <td className="p-3"><div className="flex gap-1"><button type="button" className="btn-ghost !p-2" aria-label={`Edit ${activity.type}`} title="Edit activity" onClick={() => editActivity(activity)}><Pencil size={14}/></button>{(!apiEnabled||role==='Administrator'||role==='BD Lead')&&<button type="button" className="btn-ghost !p-2" aria-label={`Delete ${activity.type}`} title="Delete activity" onClick={() => deleteActivity(activity)}><Trash2 size={14}/></button>}</div></td>}</tr>)}</tbody></table></div>
      {canEdit && <form className="card space-y-3 p-5 lg:col-span-2" onSubmit={save}><h2 className="font-semibold">{editingId ? 'Edit interaction' : 'Log an interaction'}</h2>
        <FancySelect className="input" required value={form.contactId} onChange={event => setForm(current => ({ ...current, contactId: event.target.value }))}>{permittedContacts.map(contact => <option key={contact.id} value={contact.id}>{contact.fullName}</option>)}</FancySelect>
        <FancySelect className="input" aria-label="Assigned employee" value={form.assignedToId} onChange={event=>setForm(current=>({...current,assignedToId:event.target.value}))}>{activityAssignees.map(item=><option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}</FancySelect>
        <FancySelect className="input" aria-label="Activity status" value={form.status} onChange={event=>setForm(current=>({...current,status:event.target.value as typeof current.status}))}><option>Scheduled</option><option>Completed</option><option>Cancelled</option></FancySelect>
        <input className="input" type="date" required value={form.date} onChange={event => setForm(current => ({ ...current, date: event.target.value }))} />
        <div className="grid grid-cols-2 gap-2"><label className="text-sm text-muted">Start time<input className="input mt-1" type="time" value={form.time} onChange={event=>setForm(current=>({...current,time:event.target.value}))}/></label><label className="text-sm text-muted">Duration (minutes)<input className="input mt-1" type="number" min="0" max="1440" placeholder="e.g. 30" value={form.durationMinutes} onChange={event=>setForm(current=>({...current,durationMinutes:event.target.value}))}/></label></div>
        <FancySelect className="input" value={form.type} onChange={event => setForm(current => ({ ...current, type: event.target.value, meetingLevel: '', attendees: '' }))}>{activityTypes.map(type => <option key={type}>{type}</option>)}</FancySelect>
        <FancySelect className="input" value={form.outcome} onChange={event => setForm(current => ({ ...current, outcome: event.target.value }))}>{activityOutcomes.map(outcome => <option key={outcome}>{outcome}</option>)}</FancySelect>
        {form.type.startsWith('Meeting') && <><FancySelect className="input" required={formal} value={form.meetingLevel} onChange={event => setForm(current => ({ ...current, meetingLevel: event.target.value }))}><option value="">Meeting level...</option><option>L1</option><option>L2</option><option>L3</option></FancySelect><input className="input" required={formal} placeholder="Attendees" value={form.attendees} onChange={event => setForm(current => ({ ...current, attendees: event.target.value }))} /></>}
        <textarea className="input" required maxLength={250} placeholder="Discussion summary (max 250 characters)" value={form.summary} onChange={event => setForm(current => ({ ...current, summary: event.target.value }))} />
        <div className={`rounded-xl border p-3 ${nextActionRequired?'border-pink-200 bg-pink-50/60':'border-slate-200 bg-slate-50/60'}`}><div className="mb-2 flex items-start gap-2"><span className={`mt-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${nextActionRequired?'bg-pink-100 text-pink-700':'bg-slate-200 text-slate-600'}`}>{nextActionRequired?'Required':'Optional'}</span><p className="text-xs text-slate-600">{nextActionRequired?'Every active stakeholder needs a clear next step and due date.':'Parked stakeholders can be logged without a next step.'}</p></div><div className="grid gap-2 sm:grid-cols-2"><label className="block text-sm text-slate-600">Next step<input className="input mt-1 bg-white" required={nextActionRequired} placeholder="e.g. Share the capability deck" value={form.nextAction} onChange={event => setForm(current => ({ ...current, nextAction: event.target.value }))} /></label><label className="block text-sm text-slate-600">Due date<input className="input mt-1 bg-white" required={nextActionRequired} type="date" value={form.nextActionDue} onChange={event => setForm(current => ({ ...current, nextActionDue: event.target.value }))} /></label></div></div>
        <button className="btn w-full justify-center">{editingId ? 'Save changes' : 'Save Activity'}</button>{editingId && <button type="button" className="btn-ghost w-full justify-center" onClick={() => { setEditingId(''); setForm(current => ({ ...current, summary: '', attendees: '', nextAction: '' })); }}>Cancel edit</button>}</form>}
    </div><p className="mt-3 text-xs text-muted">{apiEnabled ? 'Changes are saved to the shared CRM workspace.' : 'Demo changes are saved in this browser.'}</p><div className="sr-only" aria-live="polite">{tasks.length} follow-up tasks</div>
    {deleteTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setDeleteTarget(null); }}><section className="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="delete-activity-title"><div className="modal-heading"><div><div className="import-eyebrow">ACTIVITY HISTORY</div><h2 id="delete-activity-title">Delete this activity?</h2></div><button className="icon-button" aria-label="Close" onClick={() => setDeleteTarget(null)}>×</button></div><p className="text-sm text-muted">“{deleteTarget.summary || deleteTarget.type}” will be removed from this browser’s demo data. This can’t be undone.</p><div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="btn btn-danger" onClick={confirmDeleteActivity}><Trash2 size={15}/> Delete activity</button></div></section></div>}
  </div>;
}

export default function Activities() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'interactions';
  const flow = params.get('flow') === 'solutions' ? 'solutions' : 'recruitment';
  const tabs = [{id:'interactions',label:'All interactions'},{id:'follow-ups',label:'Follow-ups'},{id:'calendar',label:'Calendar'}];
  return <div className="space-y-4"><BusinessFlowSwitch value={flow} ariaLabel="Activities workstream" labels={{recruitment:'Recruitment activities',solutions:'Tech solutions activities'}} onChange={nextFlow=>setParams({flow:nextFlow,view})}/><nav className="flex flex-wrap gap-2 border-b border-slate-200 pb-3" aria-label="Activities and engagement views">{tabs.map(tab=><button key={tab.id} type="button" aria-pressed={view===tab.id} onClick={()=>setParams({flow,view:tab.id})} className={`btn-ghost transition-all duration-300 ${view===tab.id?'border-[#0f1b3d] bg-[#0f1b3d] text-white shadow-sm':'hover:-translate-y-0.5 hover:border-pink-200 hover:bg-pink-50 hover:text-pink-700'}`}>{tab.label}</button>)}</nav>{view==='follow-ups'?<FollowUpsPage/>:view==='calendar'?<MeetingsPage/>:<ActivityLog/>}</div>;
}
