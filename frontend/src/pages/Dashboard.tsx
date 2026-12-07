import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, Check, Clock3, Flame, IndianRupee, Linkedin, Mail, Phone, Plus, UserRound, UsersRound } from 'lucide-react';
import { useApp } from '../store/AppContext';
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
  const { role, userName, contacts, tasks, requirements, activities, accounts, dataLoading, refreshFromApi, notify } = useApp();
  const [params] = useSearchParams();
  const [queueTab, setQueueTab] = useState<'Overdue' | 'Today' | 'Upcoming'>('Overdue');
  const [activityScope, setActivityScope] = useState<'Today' | 'This Week' | 'All Activities'>('Today');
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
  const upcomingTasks = flowTasks.filter(task => task.status !== 'Completed' && task.dueDate > todayKey);
  const overdue = overdueTasks.length;
  const queueTaskSets = { Overdue: overdueTasks, Today: dueTodayTasks, Upcoming: upcomingTasks };
  const queueTasks = [...queueTaskSets[queueTab]].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const activityWeekStart = new Date(`${todayKey}T00:00:00Z`);
  activityWeekStart.setUTCDate(activityWeekStart.getUTCDate() - 6);
  const activityWeekStartKey = activityWeekStart.toISOString().slice(0, 10);
  const sortedActivities = [...visibleActivities].sort((a, b) => `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`));
  const recentActivityRows = sortedActivities.filter(activity => activityScope === 'All Activities' || (activityScope === 'Today' ? activity.date === todayKey : activity.date >= activityWeekStartKey)).slice(0, 5);
  const pressureLine = overdue > 0 ? `${overdue} overdue follow-up${overdue === 1 ? '' : 's'} need attention${hot ? ` · ${hot} hot relationship${hot === 1 ? '' : 's'} waiting` : ''}.` : dueTodayTasks.length > 0 ? `Nothing overdue today. ${dueTodayTasks.length} follow-up${dueTodayTasks.length === 1 ? '' : 's'} due today.` : 'Nothing overdue today. No follow-ups are due.';
  useEffect(() => { if (!dataLoading) setLastUpdatedAt(new Date().toISOString()); }, [dataLoading, tasks, activities, requirements, contacts]);
  useEffect(() => { const timer = window.setInterval(() => setClockNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  async function refreshDashboard() { setRefreshing(true); try { await refreshFromApi(); setLastUpdatedAt(new Date().toISOString()); notify('Dashboard refreshed.'); } catch { notify("Couldn't refresh the dashboard. Try again.", 'error'); } finally { setRefreshing(false); } }
  const visibleRequirements = requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && (flow === 'solutions' ? requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' : (requirement.requirementType || 'Staffing') === 'Staffing'));
  const openSolutionDeals = solutionDeals.filter(deal => deal.status === 'Open');
  const solutionPipelineValue = openSolutionDeals.reduce((sum, deal) => sum + Number(deal.value ?? deal.estimatedValue ?? 0), 0);
  const financialYearStart = `${localNow.getFullYear()-(localNow.getMonth()<3?1:0)}-04-01`;
  const companyRevenue = visibleRequirements.filter(requirement=>requirement.dateReceived>=financialYearStart).reduce((total, requirement) => total + (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' ? 0 : (requirement.positionsData || []).filter(position=>position.status==='Joined').reduce((sum,position)=>sum+Number(requirement.engagementType==='Project/RPO'?(requirement.projectValue||0)/Math.max(requirement.positions,1):requirement.engagementType==='Permanent hire'?position.actualRateOrFee:position.actualRateOrFee*(requirement.durationMonths||0)),0)),0);
  const financialYear = localNow.getMonth() >= 3 ? localNow.getFullYear() : localNow.getFullYear() - 1;
  const elapsedMonths = localNow.getMonth() >= 3 ? localNow.getMonth() - 2 : localNow.getMonth() + 10;
  const monthNames = ['Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Jan','Feb','Mar'];
  const revenueByMonth = monthNames.slice(0, elapsedMonths).map((month, index) => {
    const year = financialYear + (index >= 9 ? 1 : 0);
    const monthNumber = String((index + 3) % 12 + 1).padStart(2, '0');
    return { month, key: `${year}-${monthNumber}`, value: 0 };
  });
  if (flow === 'recruitment') for (const requirement of visibleRequirements) {
    if (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical') continue;
    for (const position of requirement.positionsData || []) {
      if (position.status !== 'Joined' || !position.joiningDate) continue;
      const bucket = revenueByMonth.find(item => item.key === position.joiningDate.slice(0, 7));
      if (!bucket) continue;
      const amount = requirement.engagementType === 'Project/RPO'
        ? Number(requirement.projectValue || 0) / Math.max(requirement.positions, 1)
        : Number(position.actualRateOrFee || 0) * (requirement.engagementType === 'Permanent hire' ? 1 : Number(requirement.durationMonths || 0));
      bucket.value += amount;
    }
  }
  const hasRecordedRevenue = revenueByMonth.some(item => item.value > 0);
  // Display-only fallback for the demo dashboard; never save these figures as CRM revenue.
  const sampleRevenueValues = [0, 120000, 210000, 160000, 300000, 170000, 140000, 300000, 150000, 0, 0, 0];
  const displayRevenueByMonth = flow === 'recruitment' && !hasRecordedRevenue
    ? revenueByMonth.map((item, index) => ({ ...item, value: sampleRevenueValues[index] || 0 }))
    : revenueByMonth;
  const revenueMax = Math.max(...displayRevenueByMonth.map(item => item.value), 1);
  const revenuePoints = displayRevenueByMonth.map((item, index) => ({ ...item, x: displayRevenueByMonth.length > 1 ? 22 + index * 356 / (displayRevenueByMonth.length - 1) : 200, y: 102 - item.value / revenueMax * 76 }));
  const revenueLine = revenuePoints.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const callsCount = visibleActivities.filter(activity => /^call/i.test(activity.type)).length;
  const meetingsCount = visibleActivities.filter(activity => /meeting/i.test(activity.type)).length;
  const emailsCount = visibleActivities.filter(activity => /email/i.test(activity.type)).length;
  const activeClientCount = new Set(flowContacts.map(contact => contact.account)).size;
  const companyActivityCounts = new Map<string, number>();
  for (const activity of visibleActivities) {
    const companies = new Set(activity.contactIds.map(id => contacts.find(contact => contact.id === id)?.account).filter((name): name is string => Boolean(name)));
    for (const company of companies) companyActivityCounts.set(company, (companyActivityCounts.get(company) || 0) + 1);
  }
  const activityCompanyRows = [...companyActivityCounts].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const maxCompanyActivities = Math.max(...activityCompanyRows.map(([, count]) => count), 1);
  const companyMinutes = new Map<string, number>();
  for (const activity of visibleActivities) {
    const minutes = Number(activity.durationMinutes || 0);
    if (minutes <= 0) continue;
    const companies = new Set(activity.contactIds.map(id => contacts.find(contact => contact.id === id)?.account).filter((name): name is string => Boolean(name)));
    for (const company of companies) companyMinutes.set(company, (companyMinutes.get(company) || 0) + minutes);
  }
  const timeCompanyRows = [...companyMinutes].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const totalCompanyMinutes = timeCompanyRows.reduce((total, [, minutes]) => total + minutes, 0);
  const timeDonutBackground = timeCompanyRows.length ? `conic-gradient(${timeCompanyRows.map(([company, minutes], index) => {
    const colors = ['#ff3d8b', '#0f1b3d', '#aab3c2'];
    const start = timeCompanyRows.slice(0, index).reduce((sum, [, value]) => sum + value, 0) / totalCompanyMinutes * 100;
    const end = start + minutes / totalCompanyMinutes * 100;
    return `${colors[index % colors.length]} ${start}% ${end}%`;
  }).join(', ')})` : 'conic-gradient(#e8edf5 0% 100%)';
  const mostActiveCompanies = activityCompanyRows.slice(0, 3);
  const completedTasks = flowTasks.filter(task => task.status === 'Completed').length;
  const overallFollowupRate = flowTasks.length ? Math.round(completedTasks / flowTasks.length * 100) : 0;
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
    <div className="dashboard-intro">
      <div className="dashboard-intro-main">
        <div className="eyebrow">{flow === 'solutions' ? 'TECH SOLUTIONS' : 'RECRUITMENT'}  /  {role.toUpperCase()}</div>
        <h1>{greeting}, {firstName}<span className="greeting-period">.</span></h1>
        <p>{dataLoading ? <span className="skeleton-shimmer dashboard-pressure-skeleton" aria-label="Loading dashboard summary"/> : role === 'Marketing' ? 'Your marketing work and upcoming actions, at a glance.' : pressureLine}</p>
        {isStale && <small className="dashboard-stale">Showing data from {formatDateTime(lastUpdatedAt!)} · <button type="button" onClick={() => void refreshDashboard()} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button></small>}
        {!leader && role !== 'Marketing' && <div className="dashboard-action-row"><Link className="dashboard-action-primary" to={`/clients?flow=${flow}&view=stakeholders`}><Plus size={15}/> Add Contact</Link><Link className="dashboard-action-secondary" to={`/activities?flow=${flow}&view=interactions`}><CalendarDays size={15}/> Log Interaction</Link><Link className="dashboard-action-secondary" to={`/clients?flow=${flow}&view=import`}>Import Data <ArrowRight size={14}/></Link></div>}
      </div>
      <aside className="dashboard-intro-aside">
        <div className="dashboard-date"><CalendarDays size={16}/><span>Today, {dateLabel}</span></div>
        <div className="dashboard-encouragement"><span className="dashboard-encouragement-icon"><ArrowUpRight size={18}/></span><span><b>Keep going!</b><small>Your consistent efforts are building stronger relationships.</small></span><ArrowRight size={15}/></div>
      </aside>
    </div>
    <div className="section-heading dashboard-section-heading"><div><h2>Relationship pulse</h2><p>Current portfolio snapshot</p></div><Link to={`/reports?flow=${flow}`} className="text-link">View all <ArrowRight size={15} /></Link></div>
    <section key={flow} className="metric-grid workstream-panel-enter dashboard-pulse-grid">
      <Metric label={leader ? 'Contacts' : 'My Contacts'} value={visibleContacts.length} note={leader ? 'Across the team' : 'In your portfolio'} icon={UsersRound} tone="tone-blue" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
      <Metric label="Hot Relationships" value={hot} note="Ready for a next step" icon={Flame} tone="tone-rose" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
      <Metric label="Warm Relationships" value={warm} note="Keep the conversation going" icon={UserRound} tone="tone-amber" to={`/clients?flow=${flow}&view=stakeholders`} loading={dataLoading} />
      <Metric label="Follow-ups Due" value={overdue + dueTodayTasks.length} note={`${overdue} overdue · ${dueTodayTasks.length} due today`} icon={CalendarDays} tone="tone-violet" to={`/activities?flow=${flow}&view=follow-ups`} loading={dataLoading} />
    </section>
    <div className="dashboard-mid-grid">
      <section className="panel-card dashboard-revenue-panel">
        <div className="panel-heading"><div><div className="panel-kicker">{flow === 'solutions' ? 'OPEN OPPORTUNITIES' : `FINANCIAL YEAR ${financialYear}-${String(financialYear + 1).slice(-2)}`}</div><h2>{flow === 'solutions' ? 'Tech solutions pipeline' : 'Company Revenue'}</h2><p>{flow === 'solutions' ? 'Estimated value across open solution deals.' : 'Revenue from staffing positions recorded as joined.'}</p></div><Link className="panel-link" to={flow === 'solutions' ? `/clients?flow=${flow}&view=deals` : `/reports?flow=${flow}`}>{flow === 'solutions' ? 'View deals' : 'Revenue details'} <ArrowRight size={14}/></Link></div>
        <div className="dashboard-revenue-content">
          <div className="dashboard-revenue-total"><span className="metric-icon tone-rose"><IndianRupee size={17}/></span><b>{dataLoading ? <span className="skeleton-shimmer revenue-value-skeleton" aria-label="Loading"/> : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(flow === 'solutions' ? solutionPipelineValue : companyRevenue)}</b><small>{flow === 'solutions' ? `${openSolutionDeals.length} open ${openSolutionDeals.length === 1 ? 'deal' : 'deals'}` : `Total revenue · FY ${financialYear}-${String(financialYear + 1).slice(-2)}`}</small>
            {flow === 'recruitment' && (dataLoading ? <div className="dashboard-revenue-months"><span><i className="skeleton-shimmer dashboard-month-skeleton"/><small>This month</small></span><span><i className="skeleton-shimmer dashboard-month-skeleton"/><small>Last month</small></span></div> : <div className="dashboard-revenue-months"><span><b>{new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(displayRevenueByMonth[displayRevenueByMonth.length - 1]?.value || 0)}</b><small>This month{!hasRecordedRevenue ? ' · sample' : ''}</small></span><span><b>{new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(displayRevenueByMonth[displayRevenueByMonth.length - 2]?.value || 0)}</b><small>Last month{!hasRecordedRevenue ? ' · sample' : ''}</small></span></div>)}
          </div>
          {flow === 'recruitment' ? <div className="dashboard-revenue-chart"><div className="dashboard-chart-title">Monthly joined revenue {!dataLoading && !hasRecordedRevenue && <span className="dashboard-sample-label">Sample demo figures</span>}</div>{dataLoading ? <div className="dashboard-chart-skeleton skeleton-shimmer" aria-label="Loading revenue chart"/> : <svg viewBox="0 0 400 132" role="img" aria-label={`Monthly revenue trend for the current financial year${hasRecordedRevenue ? '' : ', using sample demo figures'}`} preserveAspectRatio="none"><line x1="22" y1="24" x2="378" y2="24"/><line x1="22" y1="50" x2="378" y2="50"/><line x1="22" y1="76" x2="378" y2="76"/><line x1="22" y1="102" x2="378" y2="102"/><path className="dashboard-chart-area" d={`${revenueLine} L ${revenuePoints[revenuePoints.length - 1]?.x || 22} 102 L 22 102 Z`}/><path className="dashboard-chart-line" d={revenueLine}/>{revenuePoints.map(point=><circle key={point.key} cx={point.x} cy={point.y} r="3.2"/>)}{revenuePoints.map(point=><text key={`${point.key}-label`} x={point.x} y="123" textAnchor="middle">{point.month}</text>)}</svg>}</div> : <div className="dashboard-pipeline-deals">{openSolutionDeals.slice(0,4).map(deal=><div key={`${deal.account}-${deal.status}`}><span>{deal.account}</span><b>{new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(deal.value || deal.estimatedValue || 0))}</b></div>)}{openSolutionDeals.length===0&&<div className="dashboard-chart-empty">Open solution deals will appear here.</div>}</div>}
        </div>
      </section>
      <section className="panel-card dashboard-quick-stats">
        <div className="panel-heading"><div><div className="panel-kicker">AT A GLANCE</div><h2>Quick stats</h2></div></div>
        <div className="dashboard-quick-list">
          {[{label:'Total Calls',value:callsCount,icon:Phone,href:`/activities?flow=${flow}&type=Call`,tone:'tone-violet'},{label:'Total Meetings',value:meetingsCount,icon:CalendarDays,href:`/activities?flow=${flow}&type=Meeting`,tone:'tone-blue'},{label:'Emails Sent',value:emailsCount,icon:Mail,href:`/activities?flow=${flow}&type=Email`,tone:'tone-rose'},{label:'Active Clients',value:activeClientCount,icon:UsersRound,href:`/clients?flow=${flow}&view=accounts`,tone:'tone-green'}].map(item=><Link to={item.href} className="dashboard-quick-row" key={item.label}><span className={`metric-icon ${item.tone}`}><item.icon size={16}/></span><span>{item.label}</span><b>{dataLoading?<span className="skeleton-shimmer dashboard-quick-skeleton" aria-label="Loading"/>:item.value}</b><ArrowRight size={14}/></Link>)}
        </div>
      </section>
    </div>

    <div className="dashboard-columns">
      {role !== 'Marketing' && <section className="panel-card dashboard-queue">
        <div className="panel-heading"><div><div className="panel-kicker">PRIORITISED WORK</div><h2>My Queue <span className="dashboard-queue-total">{dataLoading ? ' ' : flowTasks.filter(task => task.status !== 'Completed').length} pending</span></h2></div><Link className="panel-link" to={`/activities?flow=${flow}&view=follow-ups`}>View all <ArrowRight size={14}/></Link></div>
        <div className="dashboard-queue-tabs" role="tablist" aria-label="Follow-ups by due date">{(['Overdue','Today','Upcoming'] as const).map(tab=><button key={tab} type="button" role="tab" aria-selected={queueTab===tab} onClick={()=>setQueueTab(tab)}>{tab} <b>{dataLoading?'':queueTaskSets[tab].length}</b></button>)}</div>
        {dataLoading ? <div className="followup-list">{Array.from({length:5},(_,index)=><div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>)}</div> : queueTasks.length ? <div className="dashboard-queue-list">{queueTasks.slice(0,5).map(task=>{const contact=contacts.find(person=>person.id===task.contactId);const Icon=taskIcon(task.title);const kind=/email|mail/i.test(task.title)?'Email':/meeting/i.test(task.title)?'Meeting':/call|phone/i.test(task.title)?'Call':'Task';const type=kind==='Meeting'?'Meeting':kind;const dueLabel=task.dueDate===todayKey?'Due today':`Due ${formatDate(task.dueDate)}`;const priority=task.priority||queueTab;return <article className="dashboard-queue-item" key={task.id}><span className={`dashboard-priority-tag priority-${String(priority).toLowerCase().replace(/[^a-z]+/g,'-')}`}>{priority}</span><div className="dashboard-queue-copy"><b>{contact?.account||'Client'}</b><span>{task.title}</span><small>{contact?.fullName?`${contact.fullName} · `:''}{dueLabel}</small></div><span className="followup-type-chip"><Icon size={14}/></span><Link className="dashboard-queue-action" to={contact?`/activities?flow=${flow}&view=interactions&contact=${encodeURIComponent(contact.id)}&type=${encodeURIComponent(type)}`:`/activities?flow=${flow}&view=follow-ups`}>{kind}</Link></article>})}</div> : <p className="dashboard-queue-empty">No {queueTab.toLowerCase()} follow-ups. New items will appear here.</p>}
      </section>}

      <section className="panel-card activity-panel">
        <div className="panel-heading"><div><div className="panel-kicker">YOUR CONVERSATIONS</div><h2>Recent Activity</h2></div><Link className="panel-link" to={`/activities?flow=${flow}`}>View all <ArrowRight size={14}/></Link></div>
        <div className="dashboard-activity-tabs" role="tablist" aria-label="Recent activity period">{(['Today','This Week','All Activities'] as const).map(scope=><button key={scope} type="button" role="tab" aria-selected={activityScope===scope} onClick={()=>setActivityScope(scope)}>{scope}</button>)}</div>
        <div className="activity-list dashboard-recent-activity">{dataLoading ? Array.from({length:5},(_,index)=><div className="dashboard-row-skeleton" key={index}><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>) : recentActivityRows.length ? recentActivityRows.map((activity,index)=>{const Icon=taskIcon(activity.type);const company=activity.account||contacts.find(contact=>activity.contactIds.includes(contact.id))?.account||'Client';return <div className="dashboard-recent-row" key={activity.id}><span className={`dashboard-recent-icon recent-icon-${index%3}`}><Icon size={15}/></span><div><b>{activity.type.replace(' (formal)','').replace(' (informal)','')} with {company}</b><span>{activity.summary}</span><small>{formatDateTime(activity.date,activity.time)}{activity.loggedBy?` · ${activity.loggedBy}`:''}</small></div><ArrowRight size={14}/></div>}) : <p className="dashboard-queue-empty">No activities in this period.</p>}</div>
        <Link className="panel-bottom-link" to={`/activities?flow=${flow}`}>See activity timeline <ArrowRight size={15}/></Link>
      </section>

      <section className="panel-card dashboard-insights">
        <div className="panel-heading"><div><div className="panel-kicker">ACCOUNT ENGAGEMENT</div><h2>Business insights</h2></div><Link className="panel-link" to={`/reports?flow=${flow}`}>View all <ArrowRight size={14}/></Link></div>
        <div className="dashboard-insights-grid">
          <article className="dashboard-insight-tile"><h3>Most active clients</h3>{dataLoading ? <span className="skeleton-shimmer dashboard-insight-loading" aria-label="Loading"/> : mostActiveCompanies.length ? mostActiveCompanies.map(([company,count],index)=><div className="dashboard-active-company" key={company}><span className={`dashboard-company-avatar avatar-tone-${index}`}>{company.slice(0,1)}</span><span><b>{company}</b><small>{count} {count===1?'activity':'activities'}</small></span></div>) : <p className="dashboard-insight-empty">Client activity will appear here when logged.</p>}</article>
          <article className="dashboard-insight-tile"><h3>Activity by company</h3>{dataLoading ? <span className="skeleton-shimmer dashboard-insight-loading" aria-label="Loading"/> : activityCompanyRows.length ? activityCompanyRows.map(([company,count])=><div className="dashboard-company-bar" key={company}><span>{company}</span><b>{Math.round(count / Math.max(visibleActivities.length,1) * 100)}%</b><i><em style={{width:`${Math.max(8,count / maxCompanyActivities * 100)}%`}}/></i></div>) : <p className="dashboard-insight-empty">No client activity recorded yet.</p>}</article>
          <article className="dashboard-insight-tile"><h3>Time Spent per Client</h3>{dataLoading ? <span className="skeleton-shimmer dashboard-insight-loading" aria-label="Loading"/> : timeCompanyRows.length ? <div className="dashboard-time-insight"><div className="dashboard-time-donut" style={{background:timeDonutBackground}} aria-label="Time spent by client"><span>{Math.floor(totalCompanyMinutes/60)}h</span></div><div className="dashboard-time-legend">{timeCompanyRows.map(([company,minutes],index)=><div key={company}><i className={`time-legend-${index}`}/><span>{company}</span><b>{Math.round(minutes/totalCompanyMinutes*100)}%</b></div>)}</div></div> : <p className="dashboard-insight-empty">Time totals appear when activity duration is recorded.</p>}</article>
          <article className="dashboard-insight-tile dashboard-completion-tile"><h3>Follow-up completion</h3>{dataLoading ? <span className="skeleton-shimmer dashboard-insight-loading" aria-label="Loading"/> : flowTasks.length ? <><div className="dashboard-completion-ring" style={{background:`conic-gradient(#ff3d8b ${overallFollowupRate * 3.6}deg, #e8edf5 0deg)`}}><span>{overallFollowupRate}%</span></div><div><b>{completedTasks} of {flowTasks.length} completed</b><small>Across this workstream</small></div></> : <p className="dashboard-insight-empty">Follow-up progress will appear when items are added.</p>}</article>
        </div>
      </section>
    </div>
  </ContentTransition>;
}
