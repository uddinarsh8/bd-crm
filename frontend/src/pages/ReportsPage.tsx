import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity as ActivityIcon, AlertCircle, ArrowRight, BriefcaseBusiness, Building2, GitBranch, Network, ShieldCheck, UserRound } from 'lucide-react';
import { PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import { REQ_STATUSES, STAGES } from '../types';
import { downloadCsv } from '../utils/csv';
import { apiDownload, apiEnabled, apiRequest } from '../utils/api';
import { FancySelect } from '../components/FancySelect';
import { accountMatchesFlow, techSolutionAccountNames } from '../utils/businessFlow';
import BusinessFlowSwitch from '../components/BusinessFlowSwitch';

const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value || 0);
const activitySeries = [
  { key: 'Calls', label: 'Calls', color: '#0f1b3d' },
  { key: 'Emails', label: 'Emails', color: '#77819a' },
  { key: 'Meetings', label: 'Meetings', color: '#b0b6c4' },
  { key: 'Other', label: 'Other', color: '#ff3d8b' },
] as const;

function CountBarList({ rows, color = '#0f1b3d' }: { rows: Array<{ label: string; value: number }>; color?: string }) {
  const maximum = Math.max(1, ...rows.map(row => Number(row.value) || 0));
  return <div className="count-bar-list" role="list">
    {rows.map(row => {
      const value = Math.max(0, Number(row.value) || 0);
      const width = value ? Math.max(2, value / maximum * 100) : 0;
      return <div className="count-bar-row" role="listitem" key={row.label}>
        <span className="count-bar-label" title={row.label}>{row.label}</span>
        <span className="count-bar-track"><span className="count-bar-fill" style={{ width: `${width}%`, backgroundColor: color }} /></span>
        <b className="count-bar-value">{value}</b>
      </div>;
    })}
  </div>;
}

function ActivityByPersonChart({ rows }: { rows: Array<{ person: string; Calls: number; Emails: number; Meetings: number; Other: number }> }) {
  const maxTotal = Math.max(1, ...rows.map(row => activitySeries.reduce((sum, series) => sum + (Number(row[series.key]) || 0), 0)));
  return <div className="activity-person-chart">
    <div className="activity-chart-legend">{activitySeries.map(series => <span key={series.key}><i style={{ backgroundColor: series.color }} />{series.label}</span>)}</div>
    {rows.map(row => {
      const total = activitySeries.reduce((sum, series) => sum + (Number(row[series.key]) || 0), 0);
      return <div className="activity-person-row" key={row.person}>
        <span className="count-bar-label" title={row.person}>{row.person}</span>
        <span className="count-bar-track activity-stack">{activitySeries.map(series => {
          const value = Math.max(0, Number(row[series.key]) || 0);
          return value ? <span className="activity-stack-segment" key={series.key} style={{ width: `${value / maxTotal * 100}%`, backgroundColor: series.color }} title={`${series.label}: ${value}`} /> : null;
        })}</span>
        <b className="count-bar-value">{total}</b>
      </div>;
    })}
  </div>;
}

interface ApiReport {
  generatedAt: string;
  weekStart: string;
  today: string;
  latestRecordAt: string | null;
  summary: { mappedContacts: number; meetingsHeld: number; openRequirements: number; openPositions: number; overdueFollowUps: number };
  relationshipDistribution: Array<{ status: string; count: number }>;
  dataQuality: { contactsReviewed: number; contactsWithGaps: number; completenessPercent: number; records: Array<{ id: string; fullName: string; missing: string[] }> } | null;
  pipeline: Array<{ stage: string; count: number; contacts: Array<{ id: string; fullName: string }> }>;
  activityByPerson: Array<{ person: string; calls: number; emails: number; meetings: number; other?: number }>;
  weekActivities: Array<{ id: string; contactId: string; date: string; loggedBy: string; type: string; outcome: string | null }>;
  overdueTasks: Array<{ id: string; contactId: string; contact: string; title: string; owner: string; dueDate: string }>;
  requirementsByStatus: Array<{ status: string; count: number }>;
  openRequirementsList: Array<{ id: string; roleTitle: string; positions: number; status: string }>;
  quietContacts: Array<{ id: string; fullName: string; designation: string | null; owner: string; lastActivityAt: string | null }>;
  hierarchy: Array<{ id: string; fullName: string; designation: string | null; relationshipRating: string; reportsToId: string | null; reportsTo: string | null }>;
}
type GrowthDealReport = { id:string; title:string; account:string; workflow:string; stage:string; status:string; estimatedValue?:number; value?:number; roi:Array<{metricName?:string;name?:string;unit:string;baselineValue?:number;baseline?:number;targetValue?:number;target?:number;actualValue?:number|null;actual?:number|null}> };
type GrowthPostReport = { id:string; topic:string; status:string; results:Array<{daysAfterPublish?:number;days?:number;reach:number;likes:number;comments:number;shares:number;newFollowers?:number;followers?:number}> };

export default function ReportsPage() {
  const { accounts, contacts, activities, tasks, requirements, role, userName, addAudit } = useApp();
  const [params, setParams] = useSearchParams();
  const flow = params.get('flow') === 'solutions' ? 'solutions' : 'recruitment';
  const solutionAccounts = techSolutionAccountNames(accounts, requirements);
  const [apiReport, setApiReport] = useState<ApiReport | null>(null);
  const [growthDeals, setGrowthDeals] = useState<GrowthDealReport[]>([]);
  const [growthPosts, setGrowthPosts] = useState<GrowthPostReport[]>([]);
  const [reportError, setReportError] = useState('');
  const [activityDays, setActivityDays] = useState<7 | 30>(30);
  const [engagementAccount, setEngagementAccount] = useState('');
  const [engagementSort, setEngagementSort] = useState<'minutes'|'activityCount'|'meetings'>('minutes');
  const [engagement, setEngagement] = useState<{clients:Array<{contactId:string;client:string;accountId:string;company:string;owner:string;activityCount:number;minutes:number;meetings:number;completedFollowUps:number;pendingFollowUps:number}>;companies:Array<{accountId:string;company:string;clientCount:number;activityCount:number;minutes:number;meetings:number;completedFollowUps:number;pendingFollowUps:number}>;summary:{activities:number;minutes:number;meetings:number;pendingFollowUps:number;completedFollowUps:number}}|null>(null);
  useEffect(() => {
    if (!apiEnabled) return;
    let active = true;
    const load = () => void apiRequest<ApiReport>('/api/reports/dashboard').then(report => { if (active) { setApiReport(report); setReportError(''); } }).catch(error => { if (active) setReportError(error instanceof Error ? error.message : 'Server report could not be loaded.'); });
    load();
    const timer = window.setInterval(load, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (apiEnabled) {
      let active=true;
      const load=async()=>{
        const requests:Promise<void>[]=[];
        if(role!=='Marketing') requests.push(apiRequest<GrowthDealReport[]>('/api/growth/deals').then(rows=>{if(active)setGrowthDeals(rows)}).catch(()=>undefined));
        if(role==='Administrator'||role==='BD Lead'||role==='Leader') requests.push(apiRequest<GrowthPostReport[]>('/api/marketing/posts').then(rows=>{if(active)setGrowthPosts(rows)}).catch(()=>undefined));
        await Promise.all(requests);
      };
      void load(); return ()=>{active=false};
    }
    try { const raw=localStorage.getItem('bdcrm-gostack-mvp-v1'); if(raw){const saved=JSON.parse(raw);setGrowthDeals(saved.deals??[]);setGrowthPosts(saved.posts??[])} } catch { /* keep report panels empty if demo data is invalid */ }
  },[role]);
  useEffect(()=>{if(!apiEnabled)return;let active=true;const query=engagementAccount?`?accountId=${encodeURIComponent(engagementAccount)}`:'';void apiRequest<NonNullable<typeof engagement>>(`/api/reports/engagement${query}`).then(value=>{if(active)setEngagement(value)}).catch(()=>{if(active)setEngagement(null)});return()=>{active=false}},[engagementAccount]);
  const today = apiReport?.today || dayKey(new Date());
  const quietCutoff = dayKey(new Date(Date.now() - 30 * 86400000));
  const weekStartDate = new Date(); weekStartDate.setDate(weekStartDate.getDate() - 6);
  const weekStart = apiReport?.weekStart || dayKey(weekStartDate);
  const visibleContacts = contacts.filter(contact => (role !== 'User' || contact.bdOwner === userName) && accountMatchesFlow(contact.account, flow, solutionAccounts, requirements));
  const permittedIds = new Set(visibleContacts.map(contact => contact.id));
  const visibleActivities = activities.filter(activity => activity.contactIds.some(id => permittedIds.has(id)) && accountMatchesFlow(activity.account || contacts.find(contact => activity.contactIds.includes(contact.id))?.account || '', flow, solutionAccounts, requirements));
  const visibleTasks = tasks.filter(task => (role !== 'User' || task.owner === userName) && permittedIds.has(task.contactId));
  const visibleRequirements = requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && (flow === 'solutions' ? requirement.requirementType === 'Business' || requirement.requirementType === 'Technical' : (requirement.requirementType || 'Staffing') === 'Staffing'));
  const openRequirements = visibleRequirements.filter(requirement => !['Closed Won', 'Closed Lost'].includes(requirement.status));
  const overdue = visibleTasks.filter(task => task.status !== 'Completed' && task.dueDate < today);
  const quiet = visibleContacts.filter(contact => !contact.lastContact || contact.lastContact < quietCutoff);
  const pipeline = STAGES.map(stage => ({ stage, count: visibleContacts.filter(contact => contact.highestStage === stage).length, contacts: visibleContacts.filter(contact => contact.highestStage === stage).map(contact => ({ id: contact.id, fullName: contact.fullName })) }));
  const thisWeek = visibleActivities.filter(activity => activity.date >= weekStart && activity.date <= today);
  const activityRangeDate = new Date(`${today}T00:00:00`); activityRangeDate.setDate(activityRangeDate.getDate() - activityDays + 1);
  const activityRangeStart = dayKey(activityRangeDate);
  const activityRange = activityDays === 7 && apiReport ? thisWeek : visibleActivities.filter(activity => activity.date >= activityRangeStart && activity.date <= today);
  const activityPeople = [...new Set(activityRange.map(activity => activity.loggedBy))];
  const activityChart = activityPeople.map(person => ({ person, Calls: activityRange.filter(activity => activity.loggedBy === person && activity.type === 'Call').length, Emails: activityRange.filter(activity => activity.loggedBy === person && activity.type === 'Email').length, Meetings: activityRange.filter(activity => activity.loggedBy === person && activity.type.startsWith('Meeting')).length, Other: activityRange.filter(activity => activity.loggedBy === person && !['Call', 'Email'].includes(activity.type) && !activity.type.startsWith('Meeting')).length }));
  const requirementChart = REQ_STATUSES.map(status => ({ status, count: visibleRequirements.filter(requirement => requirement.status === status).length }));
  const relationshipDistribution = ['Hot', 'Warm', 'Slightly Warm', 'Cold', 'Parked'].map(status => ({ status, count: visibleContacts.filter(contact => contact.relationshipStatus === status).length }));
  const positions = openRequirements.reduce((sum, requirement) => sum + requirement.positions, 0);
  const reportOpenRequirements = openRequirements.map(item => ({ id: item.id, roleTitle: item.roleTitle, positions: item.positions, status: item.status }));
  const reportOverdue = overdue.map(task => ({ id: task.id, contactId: task.contactId, contact: contacts.find(contact => contact.id === task.contactId)?.fullName || 'Contact', title: task.title, owner: task.owner, dueDate: task.dueDate }));
  const reportQuiet = quiet.map(contact => ({ id: contact.id, fullName: contact.fullName, designation: contact.designation, owner: contact.bdOwner, lastActivityAt: contact.lastContact || null }));
  const reportHierarchy = visibleContacts.map(contact => ({ id: contact.id, fullName: contact.fullName, designation: contact.designation, relationshipRating: contact.relationshipStatus, reportsToId: null, reportsTo: contact.reportsTo || null }));
  const lastUpdated = useMemo(() => (apiReport?.latestRecordAt?.slice(0, 10) && apiReport.latestRecordAt.slice(0, 10) <= today) ? apiReport.latestRecordAt.slice(0, 10) : (() => { const dates = [...visibleActivities.map(activity => activity.date), ...visibleRequirements.map(requirement => requirement.dateReceived)].filter(date => date <= today).sort(); return dates[dates.length - 1] || 'No activity yet'; })(), [apiReport, visibleActivities, visibleRequirements, today]);
  const openDeals=growthDeals.filter(deal=>deal.status==='Open' && accountMatchesFlow(deal.account, 'solutions', solutionAccounts, requirements));
  const workflowBreakdown=[...new Set(openDeals.map(deal=>deal.workflow))].map(workflow=>({workflow,count:openDeals.filter(deal=>deal.workflow===workflow).length,value:openDeals.filter(deal=>deal.workflow===workflow).reduce((sum,deal)=>sum+Number(deal.estimatedValue??deal.value??0),0)}));
  const roiMetrics=growthDeals.flatMap(deal=>deal.roi.map(metric=>({deal:deal.title,name:metric.metricName??metric.name??'ROI measure',unit:metric.unit,baseline:Number(metric.baselineValue??metric.baseline??0),target:Number(metric.targetValue??metric.target??0),actual:metric.actualValue??metric.actual??null})));
  const postResults=growthPosts.flatMap(post=>post.results.map(result=>({topic:post.topic,days:result.daysAfterPublish??result.days??0,reach:result.reach,likes:result.likes,comments:result.comments,shares:result.shares,followers:result.newFollowers??result.followers??0})));
  const localEngagement=(()=>{const selected=visibleContacts.filter(contact=>!engagementAccount||contact.accountId===engagementAccount||accounts.some(account=>account.id===engagementAccount&&account.name===contact.account));const clients=selected.map(contact=>{const rows=visibleActivities.filter(activity=>activity.contactIds.includes(contact.id));const clientTasks=visibleTasks.filter(task=>task.contactId===contact.id);return{contactId:contact.id,client:contact.fullName,accountId:contact.accountId||'',company:contact.account,owner:contact.bdOwner,activityCount:rows.length,minutes:rows.reduce((sum,item)=>sum+(item.durationMinutes||0),0),meetings:rows.filter(item=>item.type.startsWith('Meeting')).length,completedFollowUps:clientTasks.filter(item=>item.status==='Completed').length,pendingFollowUps:clientTasks.filter(item=>item.status!=='Completed').length}});const byCompany=new Map<string,NonNullable<typeof engagement>['companies'][number]>();clients.forEach(row=>{const item=byCompany.get(row.accountId||row.company)||{accountId:row.accountId,company:row.company,clientCount:0,activityCount:0,minutes:0,meetings:0,completedFollowUps:0,pendingFollowUps:0};item.clientCount++;item.activityCount+=row.activityCount;item.minutes+=row.minutes;item.meetings+=row.meetings;item.completedFollowUps+=row.completedFollowUps;item.pendingFollowUps+=row.pendingFollowUps;byCompany.set(row.accountId||row.company,item)});return{clients,companies:[...byCompany.values()].sort((a,b)=>b.minutes-a.minutes),summary:{activities:clients.reduce((s,r)=>s+r.activityCount,0),minutes:clients.reduce((s,r)=>s+r.minutes,0),meetings:clients.reduce((s,r)=>s+r.meetings,0),completedFollowUps:clients.reduce((s,r)=>s+r.completedFollowUps,0),pendingFollowUps:clients.reduce((s,r)=>s+r.pendingFollowUps,0)}}})();
  const engagementData=localEngagement;
  const sortedEngagementClients=[...engagementData.clients].sort((a,b)=>b[engagementSort]-a[engagementSort]);

  async function exportReport() {
    const rows: Array<Record<string, string | number>> = [];
    pipeline.forEach(row => rows.push({ Report: 'Pipeline by stage', Record: row.stage, Value: row.count, Details: row.contacts.map(contact => contact.fullName).join('; ') }));
    thisWeek.forEach(activity => rows.push({ Report: 'Activity this week', Record: activity.loggedBy, Value: activity.type, Details: `${activity.date} · ${activity.outcome || ''}` }));
    reportOverdue.forEach(task => rows.push({ Report: 'Overdue follow-ups', Record: task.title, Value: task.dueDate, Details: `${task.contact} / ${task.owner}` }));
    reportOpenRequirements.forEach(item => rows.push({ Report: 'Open requirements', Record: item.roleTitle, Value: item.positions, Details: item.status }));
    reportQuiet.forEach(contact => rows.push({ Report: 'Contacts gone quiet', Record: contact.fullName, Value: contact.lastActivityAt || 'Never contacted', Details: contact.owner }));
    reportHierarchy.forEach(contact => rows.push({ Report: 'Stakeholder hierarchy', Record: contact.fullName, Value: contact.relationshipRating, Details: contact.reportsTo || 'Top of branch' }));
    if (downloadCsv('bd-crm-reports.csv', rows)) addAudit({ action: 'Reports exported', entityType: 'Report', recordId: `${rows.length} rows` });
  }

  return <div className="reports-page"><PageTitle title="Reports & Analytics" sub={flow === 'solutions' ? 'Technology solution accounts, activities, opportunities, and delivery outcomes.' : 'Recruitment accounts, stakeholder activity, open roles, and fulfilment.'} action={<button className="btn-ghost" onClick={exportReport}>Export reports CSV</button>} />
    <BusinessFlowSwitch className="mb-4" value={flow} ariaLabel="Reports workstream" labels={{recruitment:'Recruitment reports',solutions:'Tech solutions reports'}} onChange={nextFlow=>setParams({flow:nextFlow})}/>
    {apiEnabled && !apiReport && !reportError && <p role="status" className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">Loading live report data…</p>}
    {reportError && <p role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">The live report is temporarily unavailable. Showing totals from the records currently loaded for your role. {reportError}</p>}
    <section className="report-overview"><div className="report-overview-heading"><div><div className="import-eyebrow">LEADERSHIP SNAPSHOT</div><h2 className="report-section-title"><Building2 size={15}/>Account overview</h2><p className="mt-1 text-xs text-muted">Latest record date: {lastUpdated}{apiReport && ` · Updated ${new Date(apiReport.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}</p></div><Link className="panel-link" to={`/clients?flow=${flow}&view=accounts`}>View accounts <ArrowRight size={14} /></Link></div>
      <div className="report-overview-grid">{[['Mapped stakeholders', visibleContacts.length, '/clients?flow='+flow+'&view=stakeholders'], ['Meetings held', visibleActivities.filter(activity => activity.type.startsWith('Meeting') && activity.date <= today).length, '/meetings'], [flow === 'solutions' ? 'Solution requirements' : 'Staffing requirements', openRequirements.length, '/clients?flow='+flow+'&view=requirements'], [flow === 'solutions' ? 'Open solution deals' : 'Open positions', flow === 'solutions' ? openDeals.length : positions, flow === 'solutions' ? '/clients?flow=solutions&view=deals' : '/clients?flow=recruitment&view=requirements'], ['Overdue follow-ups', overdue.length, '/follow-ups']].map(([label, value, to]) => <Link key={String(label)} to={String(to)}><small>{label}</small><b className={label === 'Overdue follow-ups' && Number(value) ? 'report-pink-value' : ''}>{value}</b></Link>)}</div>
      <div className="relationship-distribution"><span>Relationship rating</span>{relationshipDistribution.map(({ status, count }) => <div key={status}><i className={`relationship-dot dot-${status.toLowerCase().replace(' ', '-')}`} /><Link to={`/contacts?status=${encodeURIComponent(status)}`}>{status}</Link><b>{count}</b></div>)}</div>
    </section>

    <section className="report-card mb-4"><div className="report-card-heading"><div><div className="import-eyebrow">CLIENT ENGAGEMENT</div><h2 className="report-section-title"><ActivityIcon size={15}/>Time and activity by client</h2><p className="text-xs text-muted">Activity time is based on durations entered when logging interactions.</p></div><div className="flex flex-wrap gap-2"><FancySelect className="input" aria-label="Filter engagement by company" value={engagementAccount} onChange={event=>setEngagementAccount(event.target.value)}><option value="">All companies</option>{accounts.filter(account=>accountMatchesFlow(account.name,flow,solutionAccounts,requirements)).map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</FancySelect><FancySelect className="input" aria-label="Sort client engagement" value={engagementSort} onChange={event=>setEngagementSort(event.target.value as typeof engagementSort)}><option value="minutes">Most time spent</option><option value="activityCount">Most activities</option><option value="meetings">Most meetings</option></FancySelect></div></div><div className="report-overview-grid"><div><small>Total activity time</small><b>{Math.floor(engagementData.summary.minutes/60)}h {engagementData.summary.minutes%60}m</b></div><div><small>Activities</small><b>{engagementData.summary.activities}</b></div><div><small>Meetings</small><b>{engagementData.summary.meetings}</b></div><div><small>Follow-ups complete</small><b>{engagementData.summary.completedFollowUps}</b></div><div><small>Follow-ups pending</small><b>{engagementData.summary.pendingFollowUps}</b></div></div><div className="report-requirement-list">{engagementData.companies.map(company=><div key={company.accountId||company.company}><b>{company.company}</b><span>{Math.floor(company.minutes/60)}h {company.minutes%60}m · {company.activityCount} activities · {company.meetings} meetings · {company.pendingFollowUps} pending</span></div>)}</div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted"><th className="p-2">Client</th><th className="p-2">Company</th><th className="p-2">Owner</th><th className="p-2">Time</th><th className="p-2">Activities</th><th className="p-2">Meetings</th><th className="p-2">Follow-ups done / pending</th></tr></thead><tbody>{sortedEngagementClients.map(row=><tr className="border-b" key={row.contactId}><td className="p-2"><Link className="text-primary" to={`/contacts/${row.contactId}`}>{row.client}</Link></td><td className="p-2">{row.company}</td><td className="p-2">{row.owner}</td><td className="p-2">{Math.floor(row.minutes/60)}h {row.minutes%60}m</td><td className="p-2">{row.activityCount}</td><td className="p-2">{row.meetings}</td><td className="p-2">{row.completedFollowUps} / {row.pendingFollowUps}</td></tr>)}{!sortedEngagementClients.length&&<tr><td className="p-3 text-muted" colSpan={7}>No client engagement records are available for this filter.</td></tr>}</tbody></table></div></section>

    <div className="reports-grid">
      {flow === 'recruitment' && (role === 'BD Lead' || role === 'Administrator') && apiReport?.dataQuality && <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">DATA QUALITY</div><h2 className="report-section-title"><ShieldCheck size={15}/>Contact record completeness</h2></div><span className="report-count">{apiReport.dataQuality.completenessPercent}% complete</span></div><p className="text-sm text-muted">{apiReport.dataQuality.contactsWithGaps} of {apiReport.dataQuality.contactsReviewed} contacts are missing at least one key field.</p>{apiReport.dataQuality.records.length ? <div className="report-row-list mt-3">{apiReport.dataQuality.records.slice(0, 8).map(record => <Link to={`/contacts/${record.id}`} className="report-data-row" key={record.id}><span className="report-status-dot" /><span><b>{record.fullName}</b><small>Missing: {record.missing.join(', ')}</small></span><ArrowRight size={14} /></Link>)}</div> : <div className="report-empty mt-3">All reviewed contacts have the key fields.</div>}</section>}
      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">REPORT 02</div><h2 className="report-section-title"><GitBranch size={15}/>Pipeline by stage</h2></div><Link to={`/clients?flow=${flow}&view=pipeline`} className="panel-link">Open pipeline <ArrowRight size={13} /></Link></div><CountBarList rows={pipeline.map(row => ({ label: row.stage, value: row.count }))} /><div className="mt-2 flex flex-wrap gap-2">{pipeline.map(row => <details key={row.stage} className="text-xs"><summary className="cursor-pointer">{row.stage} · {row.count}</summary><div className="mt-1 space-y-1">{row.contacts.map(contact => <Link className="block text-primary" key={contact.id} to={`/contacts/${contact.id}`}>{contact.fullName}</Link>)}</div></details>)}</div></section>

      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">REPORT 03</div><h2 className="report-section-title"><ActivityIcon size={15}/>Activity by person · last {activityDays} days</h2></div><div className="flex items-center gap-2"><div className="activity-range-switch" aria-label="Activity chart date range"><button type="button" aria-pressed={activityDays === 7} onClick={() => setActivityDays(7)}>7 days</button><button type="button" aria-pressed={activityDays === 30} onClick={() => setActivityDays(30)}>30 days</button></div><span className="report-range">{activityRangeStart} – {today}</span></div></div>{activityChart.length ? <ActivityByPersonChart rows={activityChart} /> : <div className="report-empty">No team activity recorded in this period.</div>}<div className="mt-2 space-y-1 text-xs">{activityRange.map(activity => <Link className="block text-primary" key={activity.id} to={`/contacts/${activity.contactIds[0]}`}>{activity.date} · {activity.loggedBy} · {activity.type} · {activity.outcome}</Link>)}</div></section>

      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">REPORT 04</div><h2 className="report-section-title"><AlertCircle size={15}/>Overdue follow-ups</h2></div><span className="report-count">{overdue.length} open</span></div>{reportOverdue.length ? <div className="report-row-list">{reportOverdue.map(task => <Link to={task.contactId ? `/contacts/${task.contactId}` : '/follow-ups'} className="report-data-row" key={task.id}><span className="report-status-dot" /><span><b>{task.title}</b><small>{task.contact} / {task.owner}</small></span><time>{task.dueDate}</time></Link>)}</div> : <div className="report-empty">No overdue tasks.</div>}</section>

      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">REPORT 05</div><h2 className="report-section-title"><BriefcaseBusiness size={15}/>Open requirements</h2></div><span className="report-count">{openRequirements.length} {openRequirements.length === 1 ? 'record' : 'records'}</span></div><CountBarList rows={requirementChart.map(row => ({ label: row.status, value: row.count }))} /><div className="report-requirement-list">{reportOpenRequirements.map(requirement => <Link to={`/clients?flow=${flow}&view=requirements`} key={requirement.id}><b>{requirement.roleTitle}</b><span>{requirement.positions} positions / {requirement.status}</span></Link>)}</div></section>

      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">REPORT 06</div><h2 className="report-section-title"><UserRound size={15}/>Contacts gone quiet</h2></div><span className="report-count">30+ days</span></div>{reportQuiet.length ? <div className="report-row-list">{reportQuiet.map(contact => <Link to={`/contacts/${contact.id}`} className="report-data-row" key={contact.id}><span className="quiet-avatar">{contact.fullName.split(' ').map(part => part[0]).join('')}</span><span><b>{contact.fullName}</b><small>{contact.designation} / {contact.owner}</small></span><time>{contact.lastActivityAt || 'Never contacted'}</time></Link>)}</div> : <div className="report-empty">All visible stakeholders have recent activity.</div>}</section>

      <section className="report-card"><div className="report-card-heading"><div><div className="import-eyebrow">STAKEHOLDER COVERAGE</div><h2 className="report-section-title"><Network size={15}/>Reporting hierarchy</h2></div><Link to={`/clients?flow=${flow}&view=stakeholders`} className="panel-link">All contacts <ArrowRight size={13} /></Link></div><div className="org-report-list">{reportHierarchy.map(contact => <Link to={`/contacts/${contact.id}`} className={`org-report-row ${contact.reportsTo ? 'is-child' : ''}`} key={contact.id}><span className="org-branch">{contact.reportsTo ? '↳' : '•'}</span><span className="org-report-person"><b>{contact.fullName}</b><small>{contact.designation}</small></span><span className="org-report-status">{contact.relationshipRating}</span><small className="org-reports-to">{contact.reportsTo ? `Reports to ${contact.reportsTo}` : 'Top of branch'}</small></Link>)}</div></section>
    </div>
    {flow === 'solutions' && (    <section className="mt-5 space-y-3"><div><div className="import-eyebrow">INTEGRATED WORKFLOWS</div><h2 className="text-lg font-bold">Sales, delivery, and marketing snapshot</h2></div><div className="grid gap-4 xl:grid-cols-3"><article className="report-card"><div className="report-card-heading"><div><h3 className="report-section-title"><BriefcaseBusiness size={15}/>Opportunity pipeline</h3><p className="text-xs text-muted">Open opportunities by workflow</p></div><Link className="panel-link" to="/deals">View deals <ArrowRight size={13}/></Link></div>{workflowBreakdown.length?workflowBreakdown.map(row=><div key={row.workflow} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm"><span>{row.workflow}<small className="ml-2 text-slate-400">{row.count} open</small></span><b>{money(row.value)}</b></div>):<div className="report-empty">No sales opportunities recorded yet.</div>}</article><article className="report-card"><div className="report-card-heading"><div><h3 className="report-section-title"><ActivityIcon size={15}/>AI delivery ROI</h3><p className="text-xs text-muted">Locked baseline, target, and latest actual</p></div><Link className="panel-link" to="/ai-delivery">View delivery <ArrowRight size={13}/></Link></div>{roiMetrics.length?roiMetrics.slice(0,6).map((row,index)=><div key={`${row.deal}-${row.name}-${index}`} className="border-b border-slate-100 py-2 text-sm"><b>{row.name}</b><small className="block text-slate-500">{row.deal}</small><span className="text-xs text-slate-500">Baseline {row.baseline} {row.unit} · Target {row.target} {row.unit} · Actual {row.actual==null?'Not reported':`${row.actual} ${row.unit}`}</span></div>):<div className="report-empty">No AI delivery ROI measures recorded yet.</div>}</article>{role!=='User'&&role!=='Marketing'&&<article className="report-card"><div className="report-card-heading"><div><h3 className="report-section-title"><ActivityIcon size={15}/>LinkedIn content results</h3><p className="text-xs text-muted">Published-post performance at T+2 and T+7</p></div><Link className="panel-link" to="/marketing">View calendar <ArrowRight size={13}/></Link></div>{postResults.length?postResults.slice(0,6).map((row,index)=><div key={`${row.topic}-${row.days}-${index}`} className="border-b border-slate-100 py-2 text-sm"><b>{row.topic}</b><small className="block text-slate-500">T+{row.days}: {row.reach.toLocaleString()} reach · {row.likes} likes · {row.comments} comments · {row.shares} shares · +{row.followers} followers</small></div>):<div className="report-empty">No published-post results recorded yet.</div>}</article>}</div></section>)}
    <p className="mt-3 text-xs text-muted">Figures are filtered to the selected business workstream and the records available to your role.</p>
  </div>;
}
