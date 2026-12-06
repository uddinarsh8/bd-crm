import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, Check, Clock3, Flame, IndianRupee, Linkedin, Mail, Phone, Plus, UserRound, UsersRound } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { Contact } from '../types';
import { accountMatchesFlow, techSolutionAccountNames, type BusinessFlow } from '../utils/businessFlow';
import { apiEnabled, apiRequest } from '../utils/api';
import { formatDate, formatDateTime } from '../utils/dateFormat';
import ContentTransition from '../components/ContentTransition';

type DashboardDeal = { account: string; status: string; value?: number; estimatedValue?: number };

function Metric({ label, value, note, icon: Icon, tone, to, loading = false }: { label: string; value: number; note: string; icon: typeof UsersRound; tone: string; to: string; loading?: boolean }) {
  return <Link to={to} className="metric-card group">
    <div className={`metric-icon ${tone}`}><Icon size={18} strokeWidth={1.9} /></div>
    <div className="metric-copy"><span>{label}</span><b>{loading ? <span className="skeleton-shimmer dashboard-number-skeleton" aria-label="Loading" /> : value}</b><small>{note}</small></div>
    <ArrowUpRight className="metric-arrow" size={16} />
  </Link>;
}

export default function Dashboard() {
  const { role, userName, contacts, tasks, requirements, activities, auditEntries, recentContactIds, accounts, dataLoading, refreshFromApi, notify } = useApp();
  const [params] = useSearchParams();
  const [queueScope, setQueueScope] = useState<'Today' | 'This week'>('Today');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [clockNow, setClockNow] = useState(Date.now());
  const flow: BusinessFlow = params.get('flow') === 'solutions' ? 'solutions' : 'recruitment';
  const solutionAccounts = techSolutionAccountNames(accounts, requirements);
  const [solutionDeals, setSolutionDeals] = useState<DashboardDeal[]>(() => {
    try { return JSON.parse(localStorage.getItem('bdcrm-gostack-mvp-v1') || '{}').deals || []; } catch { return []; }
  });
  useEffect(() => {
    if (!apiEnabled) return;
    let active = true;
    void apiRequest<DashboardDeal[]>('/api/growth/deals').then(rows => { if (active) setSolutionDeals(rows); }).catch(() => { if (active) setSolutionDeals([]); });
    return () => { active = false; };
  }, []);
  const flowContacts = contacts.filter(contact => accountMatchesFlow(contact.account, flow, solutionAccounts, requirements));
  const visibleContacts = role === 'User' ? flowContacts.filter(contact => contact.bdOwner === userName) : flowContacts;
  const visibleTasks = role === 'User' ? tasks.filter(task => task.owner === userName) : tasks;
  const permittedIds = new Set(visibleContacts.map(contact => contact.id));
  const visibleActivities = activities.filter(activity => activity.contactIds.some(id => permittedIds.has(id)));
  const localNow = new Date();
  const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(localNow);
  const todayKey = `${todayParts.find(part => part.type === 'year')?.value}-${todayParts.find(part => part.type === 'month')?.value}-${todayParts.find(part => part.type === 'day')?.value}`;
  const hot = visibleContacts.filter(c => c.relationshipStatus === 'Hot').length;
  const warm = visibleContacts.filter(c => c.relationshipStatus === 'Warm').length;
  const flowTasks = visibleTasks.filter(task => {
    const contact = contacts.find(person => person.id === task.contactId);
    return contact ? accountMatchesFlow(contact.account, flow, solutionAccounts, requirements) : flow === 'recruitment';
  });
  const overdueTasks = flowTasks.filter(task => task.status !== 'Completed' && task.dueDate < todayKey);
  const dueTodayTasks = flowTasks.filter(task => task.status !== 'Completed' && task.dueDate === todayKey);
  const overdue = overdueTasks.length;
  const dueSoonDefinitionConfirmed = false; // TODO: the team must confirm the due-soon window.
  const dueSoonTasks: typeof flowTasks = [];
  const monday = new Date(`${todayKey}T00:00:00+05:30`);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(monday);
  const daysUntilSunday = 6 - ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(weekday);
  monday.setUTCDate(monday.getUTCDate() + daysUntilSunday);
  const weekEnd = monday.toISOString().slice(0, 10);
  const queueEnd = queueScope === 'Today' ? todayKey : weekEnd;
  const queueTasks = [...new Map(flowTasks.filter(task => task.status !== 'Completed' && (task.dueDate < todayKey || task.dueDate <= queueEnd)).map(task => [task.id, task])).values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const taskGroup = (title: string) => /linkedin/i.test(title) ? 'LinkedIn' : /email|mail/i.test(title) ? 'Emails' : /meeting/i.test(title) ? 'Meetings' : /call|phone/i.test(title) ? 'Calls' : 'Other follow-ups';
  const queueGroups = [...new Set(queueTasks.map(task => taskGroup(task.title)))].map(group => ({ name: group, tasks: queueTasks.filter(task => taskGroup(task.title) === group) }));
  const onTrackCount = flowTasks.filter(task => task.status !== 'Completed' && task.dueDate >= todayKey).length;
  const completionEntriesToday = auditEntries.filter(entry => entry.action === 'Follow-up completed' && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(entry.timestamp)) === todayKey);
  const completedTodayIds = new Set(completionEntriesToday.map(entry => entry.recordId));
  const progressTaskIds = new Set([...flowTasks.filter(task => task.dueDate === todayKey).map(task => task.id), ...completedTodayIds]);
  const completedTodayCount = [...completedTodayIds].filter(id => progressTaskIds.has(id)).length;
  const dayProgressPercent = progressTaskIds.size ? Math.min(100, Math.round(completedTodayCount / progressTaskIds.size * 100)) : 0;
  const canShowDayProgress = !apiEnabled || auditEntries.length > 0;
  const readyRequirement = requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && (flow === 'solutions' ? requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' : (requirement.requirementType || 'Staffing') === 'Staffing')).find(requirement => activities.some(activity => activity.status !== 'Cancelled' && activity.meetingLevel === 'L1' && activity.contactIds.includes(requirement.raisedByContactId || '')));
  const pressureLine = overdue > 0 ? `${overdue} overdue follow-up${overdue === 1 ? '' : 's'} need attention${hot ? ` · ${hot} hot relationship${hot === 1 ? '' : 's'} waiting` : ''}.` : dueTodayTasks.length > 0 ? `Nothing overdue today. ${dueTodayTasks.length} follow-up${dueTodayTasks.length === 1 ? '' : 's'} due today.` : 'Nothing overdue today. No follow-ups are due.';
  useEffect(() => { if (!dataLoading) setLastUpdatedAt(new Date().toISOString()); }, [dataLoading, tasks, activities, requirements, contacts]);
  useEffect(() => { const timer = window.setInterval(() => setClockNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  async function refreshDashboard() { setRefreshing(true); try { await refreshFromApi(); setLastUpdatedAt(new Date().toISOString()); notify('Dashboard refreshed.'); } catch { notify("Couldn't refresh the dashboard. Try again.", 'error'); } finally { setRefreshing(false); } }
  const visibleRequirements = requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && (flow === 'solutions' ? requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' : (requirement.requirementType || 'Staffing') === 'Staffing'));
  const openSolutionDeals = solutionDeals.filter(deal => deal.status === 'Open');
  const solutionPipelineValue = openSolutionDeals.reduce((sum, deal) => sum + Number(deal.value ?? deal.estimatedValue ?? 0), 0);
  const financialYearStart = `${localNow.getFullYear()-(localNow.getMonth()<3?1:0)}-04-01`;
  const companyRevenue = visibleRequirements.filter(requirement=>requirement.dateReceived>=financialYearStart).reduce((total, requirement) => total + (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' ? 0 : (requirement.positionsData || []).filter(position=>position.status==='Joined').reduce((sum,position)=>sum+Number(requirement.engagementType==='Project/RPO'?(requirement.projectValue||0)/Math.max(requirement.positions,1):requirement.engagementType==='Permanent hire'?position.actualRateOrFee:position.actualRateOrFee*(requirement.durationMonths||0)),0)),0);
  const leader = role === 'Leader';
  const firstName = userName.split(' ')[0];
  const dateLabel = formatDate(new Date());
  const localHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const greeting = localHour < 12 ? 'Good morning' : localHour < 17 ? 'Good afternoon' : 'Good evening';
  const isStale = Boolean(apiEnabled && lastUpdatedAt && clockNow - Date.parse(lastUpdatedAt) > 5 * 60_000);
  const taskIcon = (title: string) => {
    const value = title.toLowerCase();
    if (value.includes('linkedin')) return Linkedin;
    if (value.includes('email') || value.includes('mail')) return Mail;
    if (value.includes('meeting')) return CalendarDays;
    if (value.includes('call')) return Phone;
    return Clock3;
  };

  return <ContentTransition transitionKey={flow} className="dashboard-page">
    <div className="dashboard-heading">
      <div><div className="eyebrow">{flow === 'solutions' ? 'TECH SOLUTIONS' : 'RECRUITMENT'}  /  {role.toUpperCase()}</div><h1>{greeting}, {firstName}<span className="greeting-period">.</span></h1><p>{dataLoading ? <span className="skeleton-shimmer dashboard-pressure-skeleton" aria-label="Loading dashboard summary"/> : role === 'Marketing' ? 'Your marketing work and upcoming actions, at a glance.' : pressureLine}</p>{isStale && <small className="dashboard-stale">Showing data from {formatDateTime(lastUpdatedAt!)} · <button type="button" onClick={() => void refreshDashboard()} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button></small>}</div>
      <div className="date-pill"><CalendarDays size={15} />{dateLabel}</div>
    </div>
    {!leader && role !== 'Marketing' && <div className="dashboard-action-row"><Link className="dashboard-action-secondary" to={`/clients?flow=${flow}&view=stakeholders`}><Plus size={15}/> Add a contact</Link><Link className="dashboard-action-primary" to={`/activities?flow=${flow}&view=interactions`}>Log an interaction <ArrowRight size={14}/></Link><Link className="dashboard-action-secondary" to={`/clients?flow=${flow}&view=import`}>Import data <ArrowRight size={14}/></Link></div>}

    {/* Keep the welcome banner mounted once; switching workstreams only changes the data below. */}
    <section className="welcome-panel" aria-label="Business development workspace">
      <div className="welcome-copy"><div className="welcome-label"><span /> YOUR BD DESK</div><h2>{leader ? 'The team is building momentum.' : 'Make the next conversation count.'}</h2><p>{leader ? 'A live view of client relationships and team activity.' : 'A thoughtful follow-up today can move a relationship forward.'}</p>
      </div>
      <div className="welcome-art" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit-core"><UsersRound size={29} strokeWidth={1.5}/></div><span className="orbit-node node-one"/><span className="orbit-node node-two"/><span className="orbit-node node-three"/></div>
      <div className="welcome-foot"><span>NTT DATA</span><i /> Relationship workspace</div>
    </section>

    <div className="section-heading"><div><h2>Relationship pulse</h2><p>Current portfolio snapshot</p></div><Link to={`/reports?flow=${flow}`} className="text-link">View reports <ArrowRight size={15} /></Link></div>
    <section key={flow} className="metric-grid workstream-panel-enter">
      {leader ? <>
        <Metric label="Accounts" value={accounts.filter(account => accountMatchesFlow(account.name, flow, solutionAccounts, requirements)).length} note="Across this workstream" icon={UsersRound} tone="tone-blue" to={`/clients?flow=${flow}&view=accounts`} loading={dataLoading} />
        <Metric label="Contacts mapped" value={visibleContacts.length} note="Known stakeholders" icon={UserRound} tone="tone-violet" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
        <Metric label={flow === 'solutions' ? 'Solution requirements' : 'Open requirements'} value={visibleRequirements.filter(r => !r.status.startsWith('Closed')).length} note="Active opportunities" icon={Check} tone="tone-green" to={`/clients?flow=${flow}&view=requirements`} loading={dataLoading} />
        <Metric label="Quiet relationships" value={visibleContacts.filter(c => !c.lastContact || c.lastContact < new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)).length} note="30+ days without contact" icon={Clock3} tone="tone-amber" to={`/reports?flow=${flow}`} loading={dataLoading} />
      </> : <>
        <Metric label={flow === 'solutions' ? 'My solution stakeholders' : 'My contacts'} value={visibleContacts.length} note="In your portfolio" icon={UsersRound} tone="tone-blue" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
        <Metric label="Hot relationships" value={hot} note="Ready for a next step" icon={Flame} tone="tone-rose" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
        <Metric label="Warm relationships" value={warm} note="Keep the conversation going" icon={UserRound} tone="tone-amber" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
        <Link to="/activities?view=follow-ups" className="metric-card dashboard-followup-split"><div className="metric-icon tone-violet"><Clock3 size={18}/></div><div className="metric-copy"><span>Follow-up status</span><div className="followup-split-values"><b>{onTrackCount}<small>On track</small></b><b>{dueSoonDefinitionConfirmed ? dueSoonTasks.length : '—'}<small>Due soon</small></b><b>{overdue}<small>Overdue</small></b></div><small>{dueSoonDefinitionConfirmed ? 'Based on the confirmed due-soon window' : 'Due-soon rule pending team confirmation'}</small></div><ArrowUpRight className="metric-arrow" size={16}/></Link>
      </>}
    </section>
    {!dataLoading && role !== 'Marketing' && canShowDayProgress && <section className="dashboard-day-progress"><div><b>Your day</b><span>{completedTodayCount} of {progressTaskIds.size} follow-ups cleared today</span></div><div className="dashboard-progress-track"><i style={{ width: `${dayProgressPercent}%` }}/></div></section>}
    {flow === 'recruitment' ? <section className="card mb-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#ff3d8b] p-4 sm:p-5 workstream-panel-enter" aria-label="Company Revenue"><div><div className="eyebrow">CURRENT FINANCIAL YEAR</div><h2 className="mt-1 text-lg font-bold">Company Revenue</h2><p className="text-sm text-muted">Calculated from staffing positions marked Joined. Business and technical requirements do not add revenue.</p></div><div className="company-revenue-value"><span className="metric-icon tone-rose"><IndianRupee size={16} strokeWidth={1.9}/></span><b className="text-2xl font-bold text-[#0f1b3d]">{dataLoading ? <span className="skeleton-shimmer revenue-value-skeleton" aria-label="Loading"/> : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(companyRevenue)}</b></div></section> : <section className="card mb-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#ff3d8b] p-4 sm:p-5 workstream-panel-enter" aria-label="Tech solutions pipeline"><div><div className="eyebrow">OPEN OPPORTUNITIES</div><h2 className="mt-1 text-lg font-bold">Tech solutions pipeline</h2><p className="text-sm text-muted">Estimated value across open solution deals.</p></div><div className="text-right"><b className="block text-2xl font-bold text-[#0f1b3d]">{dataLoading ? <span className="skeleton-shimmer revenue-value-skeleton" aria-label="Loading"/> : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(solutionPipelineValue)}</b><small className="text-muted">{dataLoading ? <span className="skeleton-shimmer revenue-note-skeleton" aria-label="Loading"/> : <>{openSolutionDeals.length} open {openSolutionDeals.length === 1 ? 'deal' : 'deals'}</>}</small></div></section>}

    <div className="dashboard-columns">
      {role !== 'Marketing' && <section className="panel-card dashboard-queue">
        <div className="panel-heading"><div><div className="panel-kicker">PRIORITISED WORK</div><h2>My queue</h2></div><div className="flex items-center gap-2"><div className="dashboard-scope" role="group" aria-label="Dashboard queue period">{(['Today','This week'] as const).map(scope=><button key={scope} type="button" aria-pressed={queueScope===scope} onClick={()=>setQueueScope(scope)}>{scope}</button>)}</div><Link className="panel-link" to={`/activities?flow=${flow}&view=follow-ups`}>All follow-ups <ArrowRight size={14}/></Link></div></div>
        {dataLoading ? <div className="followup-list">{Array.from({length:3},(_,index)=><div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>)}</div> : <><div className="dashboard-queue-groups">{queueGroups.map(group=><details key={group.name} open={group.name===queueGroups[0]?.name}><summary>{group.name} due <b>{group.tasks.length}</b></summary><div className="dashboard-queue-list">{group.tasks.slice(0,5).map(task=>{const contact=contacts.find(person=>person.id===task.contactId);const daysLate=Math.max(0,Math.floor((Date.parse(`${todayKey}T00:00:00+05:30`)-Date.parse(`${task.dueDate}T00:00:00+05:30`))/86400000));const Icon=taskIcon(task.title);return <article className="dashboard-queue-item" key={task.id}><span className="followup-type-chip"><Icon size={15}/></span><div className="dashboard-queue-copy"><b>{contact?.fullName||'Contact'} · {contact?.account||'Account'}</b><span>{task.title}</span><small>{task.dueDate<todayKey?`Waiting ${daysLate} day${daysLate===1?'':'s'} · Follow-up past due`:'Due today'}</small></div><div className="dashboard-queue-actions"><Link to={`/activities?flow=${flow}&view=follow-ups&complete=${encodeURIComponent(task.id)}`}>Complete</Link>{contact&&<Link to={`/activities?flow=${flow}&view=interactions&contact=${encodeURIComponent(contact.id)}&type=Call`}>Log a call</Link>}</div></article>})}</div></details>)}</div>{queueTasks.length===0&&<p className="dashboard-queue-empty">Nothing due {queueScope==='Today'?'today':'this week'}. New follow-ups will appear here.</p>}</>}
        {readyRequirement&&!dataLoading&&<Link className="dashboard-ready-nudge" to={`/clients?flow=${flow}&view=requirements`}><Check size={15}/><span>1 requirement may be ready to review — an L1 meeting is recorded.</span><ArrowRight size={14}/></Link>}
        <Link className="panel-bottom-link" to={`/activities?flow=${flow}&view=follow-ups`}>Open follow-up board <ArrowRight size={15}/></Link>
      </section>}

      <section className="panel-card activity-panel">
        <div className="panel-heading"><div><div className="panel-kicker">RECENT CONVERSATIONS</div><h2>Activity</h2></div><Link className="panel-link" to="/activities">View all <ArrowRight size={14}/></Link></div>
        <div className="activity-list">{dataLoading ? Array.from({length: 4}, (_, index) => <div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>) : visibleActivities.slice(0, 4).map((a, i) => <div className="activity-row" key={a.id}>
          <div className={`activity-dot activity-dot-${i % 3}`}><span /></div><div className="activity-main"><div><b>{a.type.replace(' (formal)', '').replace(' (informal)', '')}</b>{a.meetingLevel && <span className="level-chip">{a.meetingLevel}</span>}<time>{formatDateTime(a.date,a.time)}</time></div><p>{a.summary}</p><small>{a.loggedBy}</small></div>
        </div>)}</div>
        <Link className="panel-bottom-link" to="/activities">See activity timeline <ArrowRight size={15}/></Link>
      </section>

      <section className="panel-card">
        <div className="panel-heading"><div><div className="panel-kicker">PICK UP WHERE YOU LEFT OFF</div><h2>Recently viewed</h2></div><Link className="panel-link" to="/contacts">All contacts <ArrowRight size={14}/></Link></div>
        <div className="followup-list">{recentContactIds.map(id => visibleContacts.find(contact => contact.id === id)).filter((contact): contact is Contact => Boolean(contact)).slice(0, 5).map((contact, index) => <Link key={contact.id} to={`/contacts/${contact.id}`} className="followup-row"><div className="followup-marker"><span>{String(index + 1).padStart(2, '0')}</span></div><div className="followup-main"><b>{contact.fullName}</b><span>{contact.designation} / {contact.account}</span></div><div className="followup-date">{contact.relationshipStatus}</div></Link>)}{recentContactIds.length === 0 && <p className="p-4 text-sm text-muted">Contacts you open will appear here.</p>}</div>
      </section>
    </div>
  </ContentTransition>;
}
