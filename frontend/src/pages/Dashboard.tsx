import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, Check, Clock3, Flame, IndianRupee, Linkedin, Mail, Phone, Plus, UserRound, UsersRound } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { Contact } from '../types';
import BusinessFlowSwitch from '../components/BusinessFlowSwitch';
import { accountMatchesFlow, techSolutionAccountNames, type BusinessFlow } from '../utils/businessFlow';
import { apiEnabled, apiRequest } from '../utils/api';

type DashboardDeal = { account: string; status: string; value?: number; estimatedValue?: number };

function Metric({ label, value, note, icon: Icon, tone, to, loading = false }: { label: string; value: number; note: string; icon: typeof UsersRound; tone: string; to: string; loading?: boolean }) {
  return <Link to={to} className="metric-card group">
    <div className={`metric-icon ${tone}`}><Icon size={18} strokeWidth={1.9} /></div>
    <div className="metric-copy"><span>{label}</span><b>{loading ? <span className="skeleton-shimmer dashboard-number-skeleton" aria-label="Loading" /> : value}</b><small>{note}</small></div>
    <ArrowUpRight className="metric-arrow" size={16} />
  </Link>;
}

export default function Dashboard() {
  const { role, userName, contacts, tasks, requirements, activities, recentContactIds, accounts, dataLoading } = useApp();
  const [params, setParams] = useSearchParams();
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
  const todayKey = `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, '0')}-${String(localNow.getDate()).padStart(2, '0')}`;
  const hot = visibleContacts.filter(c => c.relationshipStatus === 'Hot').length;
  const warm = visibleContacts.filter(c => c.relationshipStatus === 'Warm').length;
  const overdue = visibleTasks.filter(t => t.status !== 'Completed' && t.dueDate < todayKey).length;
  const visibleRequirements = requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && (flow === 'solutions' ? requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' : (requirement.requirementType || 'Staffing') === 'Staffing'));
  const openSolutionDeals = solutionDeals.filter(deal => deal.status === 'Open');
  const solutionPipelineValue = openSolutionDeals.reduce((sum, deal) => sum + Number(deal.value ?? deal.estimatedValue ?? 0), 0);
  const financialYearStart = `${localNow.getFullYear()-(localNow.getMonth()<3?1:0)}-04-01`;
  const companyRevenue = visibleRequirements.filter(requirement=>requirement.dateReceived>=financialYearStart).reduce((total, requirement) => total + (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' ? 0 : (requirement.positionsData || []).filter(position=>position.status==='Joined').reduce((sum,position)=>sum+Number(requirement.engagementType==='Project/RPO'?(requirement.projectValue||0)/Math.max(requirement.positions,1):requirement.engagementType==='Permanent hire'?position.actualRateOrFee:position.actualRateOrFee*(requirement.durationMonths||0)),0)),0);
  const leader = role === 'Leader';
  const firstName = userName.split(' ')[0];
  const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const localHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const greeting = localHour < 12 ? 'Good morning' : localHour < 17 ? 'Good afternoon' : 'Good evening';
  const taskIcon = (title: string) => {
    const value = title.toLowerCase();
    if (value.includes('linkedin')) return Linkedin;
    if (value.includes('email') || value.includes('mail')) return Mail;
    if (value.includes('meeting')) return CalendarDays;
    if (value.includes('call')) return Phone;
    return Clock3;
  };

  return <div className="dashboard-page">
    <div className="dashboard-heading">
      <div><div className="eyebrow">{flow === 'solutions' ? 'TECH SOLUTIONS' : 'RECRUITMENT'}  /  {role.toUpperCase()}</div><h1>{greeting}, {firstName}<span className="greeting-period">.</span></h1><p>{flow === 'solutions' ? 'Your technology opportunities and client relationships, at a glance.' : 'Your recruitment relationships and open roles, at a glance.'}</p></div>
      <div className="date-pill"><CalendarDays size={15} />{dateLabel}</div>
    </div>

    <BusinessFlowSwitch value={flow} ariaLabel="Dashboard workstream" onChange={nextFlow => setParams(nextFlow === 'recruitment' ? {} : { flow: nextFlow })} />

    {/* Keep the welcome banner mounted once; switching workstreams only changes the data below. */}
    <section className="welcome-panel" aria-label="Business development workspace">
      <div className="welcome-copy"><div className="welcome-label"><span /> YOUR BD DESK</div><h2>{leader ? 'The team is building momentum.' : 'Make the next conversation count.'}</h2><p>{leader ? 'A live view of client relationships and team activity.' : 'A thoughtful follow-up today can move a relationship forward.'}</p>
        {!leader && <div className="welcome-actions"><Link className="welcome-primary" to={`/clients?flow=${flow}&view=stakeholders`}><Plus size={16} /> Add a contact</Link><Link className="welcome-secondary" to={`/activities?flow=${flow}&view=interactions`}>Log an interaction <ArrowRight size={15} /></Link><Link className="welcome-secondary" to="/import">Import data <ArrowRight size={15} /></Link></div>}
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
        <Metric label="Overdue follow-ups" value={overdue} note="Needs your attention" icon={Clock3} tone="tone-violet" to="/follow-ups" loading={dataLoading} />
      </>}
    </section>
    {flow === 'recruitment' ? <section className="card mb-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#ff3d8b] p-4 sm:p-5 workstream-panel-enter" aria-label="Company Revenue"><div><div className="eyebrow">CURRENT FINANCIAL YEAR</div><h2 className="mt-1 text-lg font-bold">Company Revenue</h2><p className="text-sm text-muted">Calculated from staffing positions marked Joined. Business and technical requirements do not add revenue.</p></div><div className="company-revenue-value"><span className="metric-icon tone-rose"><IndianRupee size={16} strokeWidth={1.9}/></span><b className="text-2xl font-bold text-[#0f1b3d]">{dataLoading ? <span className="skeleton-shimmer revenue-value-skeleton" aria-label="Loading"/> : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(companyRevenue)}</b></div></section> : <section className="card mb-5 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-[#ff3d8b] p-4 sm:p-5 workstream-panel-enter" aria-label="Tech solutions pipeline"><div><div className="eyebrow">OPEN OPPORTUNITIES</div><h2 className="mt-1 text-lg font-bold">Tech solutions pipeline</h2><p className="text-sm text-muted">Estimated value across open solution deals.</p></div><div className="text-right"><b className="block text-2xl font-bold text-[#0f1b3d]">{dataLoading ? <span className="skeleton-shimmer revenue-value-skeleton" aria-label="Loading"/> : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(solutionPipelineValue)}</b><small className="text-muted">{dataLoading ? <span className="skeleton-shimmer revenue-note-skeleton" aria-label="Loading"/> : <>{openSolutionDeals.length} open {openSolutionDeals.length === 1 ? 'deal' : 'deals'}</>}</small></div></section>}

    <div className="dashboard-columns">
      {!leader && <section className="panel-card">
        <div className="panel-heading"><div><div className="panel-kicker">KEEP THINGS MOVING</div><h2>Next up</h2></div><Link className="panel-link" to="/follow-ups">All follow-ups <ArrowRight size={14}/></Link></div>
        <div className="followup-list">{dataLoading ? Array.from({length: 4}, (_, index) => <div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>) : visibleTasks.slice(0, 4).map((t, i) => <Link key={t.id} to="/follow-ups" className="followup-row">
          <div className="followup-marker followup-type-icon"><span className="followup-type-chip"><>{(() => { const Icon = taskIcon(t.title); return <Icon size={16}/>; })()}</></span></div>
          <div className="followup-main"><b>{t.title}</b><span>{contacts.find(c => c.id === t.contactId)?.fullName || 'Contact'}  /  {t.owner}</span></div>
          <div className={`followup-date ${t.status === 'Overdue' ? 'date-overdue' : ''}`}>{t.status === 'Overdue' ? 'Overdue' : t.dueDate.slice(5)}</div>
        </Link>)}</div>
        <Link className="panel-bottom-link" to="/follow-ups">Open follow-up board <ArrowRight size={15}/></Link>
      </section>}

      <section className="panel-card activity-panel">
        <div className="panel-heading"><div><div className="panel-kicker">RECENT CONVERSATIONS</div><h2>Activity</h2></div><Link className="panel-link" to="/activities">View all <ArrowRight size={14}/></Link></div>
        <div className="activity-list">{dataLoading ? Array.from({length: 4}, (_, index) => <div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>) : visibleActivities.slice(0, 4).map((a, i) => <div className="activity-row" key={a.id}>
          <div className={`activity-dot activity-dot-${i % 3}`}><span /></div><div className="activity-main"><div><b>{a.type.replace(' (formal)', '').replace(' (informal)', '')}</b>{a.meetingLevel && <span className="level-chip">{a.meetingLevel}</span>}<time>{a.date.slice(5)}</time></div><p>{a.summary}</p><small>{a.loggedBy}</small></div>
        </div>)}</div>
        <Link className="panel-bottom-link" to="/activities">See activity timeline <ArrowRight size={15}/></Link>
      </section>

      <section className="panel-card">
        <div className="panel-heading"><div><div className="panel-kicker">PICK UP WHERE YOU LEFT OFF</div><h2>Recently viewed</h2></div><Link className="panel-link" to="/contacts">All contacts <ArrowRight size={14}/></Link></div>
        <div className="followup-list">{recentContactIds.map(id => visibleContacts.find(contact => contact.id === id)).filter((contact): contact is Contact => Boolean(contact)).slice(0, 5).map((contact, index) => <Link key={contact.id} to={`/contacts/${contact.id}`} className="followup-row"><div className="followup-marker"><span>{String(index + 1).padStart(2, '0')}</span></div><div className="followup-main"><b>{contact.fullName}</b><span>{contact.designation} / {contact.account}</span></div><div className="followup-date">{contact.relationshipStatus}</div></Link>)}{recentContactIds.length === 0 && <p className="p-4 text-sm text-muted">Contacts you open will appear here.</p>}</div>
      </section>
    </div>
  </div>;
}
