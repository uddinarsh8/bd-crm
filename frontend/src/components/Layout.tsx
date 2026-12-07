import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Activity, BarChart3, Building2, CalendarDays, ChevronDown, HelpCircle, History, LayoutDashboard, LogOut, Menu, Megaphone, Search, Settings2, Users, X } from 'lucide-react';
import { useApp } from '../store/AppContext';
import BusinessFlowSwitch from './BusinessFlowSwitch';
import NotificationCenter from './NotificationCenter';
import ContentTransition from './ContentTransition';
import { formatDate } from '../utils/dateFormat';
import { accountMatchesFlow, techSolutionAccountNames } from '../utils/businessFlow';

const GROUPS = [
  { label: 'WORKSPACE', items: [['/', 'Dashboard', LayoutDashboard], ['/clients', 'Clients', Building2], ['/candidates', 'Candidates', Users]] },
  { label: 'ACTIVITY & ENGAGEMENT', items: [['/activities', 'Activities & Engagement', Activity]] },
  { label: 'GROWTH', items: [['/reports', 'Reports', BarChart3], ['/marketing', 'Marketing', Megaphone]] },
  { label: 'TOOLS', items: [['/audit', 'Audit History', History], ['/admin', 'Administration', Settings2]] },
] as const;

const TITLES: Record<string, string> = {
  '/': 'Dashboard', '/clients': 'Clients', '/candidates': 'Candidates', '/accounts': 'Accounts', '/contacts': 'Contacts', '/activities': 'Activities & Engagement',
  '/follow-ups': 'Follow-ups', '/meetings': 'Meetings', '/requirements': 'Requirements',
  '/pipeline': 'Pipeline', '/deals': 'Deals', '/outreach': 'Outreach', '/ai-delivery': 'AI Delivery', '/marketing': 'Marketing', '/weekly-plan': 'Weekly Plan', '/reports': 'Reports', '/import': 'Data Import', '/audit': 'Audit History', '/admin': 'Administration',
};

export default function Layout() {
  const { role, userName, canAdmin, tasks, contacts, accounts, requirements, apiMode, dataLoading, connectionLost, refreshFromApi } = useApp();
  const [retryingConnection, setRetryingConnection] = useState(false);
  const { pathname, search: locationSearch } = useLocation();
  const navigate = useNavigate();
  async function retryConnection() {
    setRetryingConnection(true);
    try { await refreshFromApi(); }
    catch { /* The connection banner stays visible so the user can retry again. */ }
    finally { setRetryingConnection(false); }
  }
  useEffect(() => {
    if (!apiMode || !connectionLost) return;
    const retryTimer = window.setInterval(() => { void refreshFromApi().catch(() => undefined); }, 8000);
    return () => window.clearInterval(retryTimer);
  }, [apiMode, connectionLost]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState<'help' | null>(null);
  const requestedFlow = new URLSearchParams(locationSearch).get('flow');
  const activeFlow = requestedFlow === 'solutions' || requestedFlow === 'recruitment'
    ? requestedFlow
    : sessionStorage.getItem('bdcrm-business-flow') === 'solutions' ? 'solutions' : 'recruitment';
  const today = formatDate(new Date());
  const title = pathname.startsWith('/contacts/') ? 'Contact profile' : (TITLES[pathname] || 'BD CRM');
  const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const todayKey = `${todayParts.find(part => part.type === 'year')?.value}-${todayParts.find(part => part.type === 'month')?.value}-${todayParts.find(part => part.type === 'day')?.value}`;
  const solutionAccounts = techSolutionAccountNames(accounts, requirements);
  const contactAccounts = new Map(contacts.map(contact => [contact.id, contact.account]));
  const flowTasks = tasks.filter(task => {
    const account = contactAccounts.get(task.contactId);
    return account
      ? accountMatchesFlow(account, activeFlow, solutionAccounts, requirements)
      : activeFlow === 'recruitment';
  });
  const permittedTasks = role === 'User' ? flowTasks.filter(task => task.owner === userName) : flowTasks;
  const overdueCount = permittedTasks.filter(task => task.status !== 'Completed' && task.dueDate < todayKey).length;
  function signOut() { if (apiMode) sessionStorage.clear(); else ['bdcrm-demo-session','bdcrm-demo-role','bdcrm-demo-name'].forEach(key => sessionStorage.removeItem(key)); window.location.href = '/login'; }
  const searchTerm = search.trim().toLowerCase();
  const searchContacts = searchTerm && role !== 'Marketing' ? contacts.filter(contact => (role !== 'User' || contact.bdOwner === userName) && `${contact.fullName} ${contact.account} ${contact.designation} ${contact.vertical}`.toLowerCase().includes(searchTerm)).slice(0, 5) : [];
  const searchAccounts = searchTerm && role !== 'Marketing' ? accounts.filter(account => account.name.toLowerCase().includes(searchTerm)).slice(0, 3) : [];
  const searchRequirements = searchTerm && role !== 'Marketing' ? requirements.filter(requirement => (role !== 'User' || requirement.bdOwner === userName) && `${requirement.reqCode} ${requirement.roleTitle} ${requirement.raisedBy}`.toLowerCase().includes(searchTerm)).slice(0, 3) : [];
  const flowAwarePaths = new Set(['/', '/clients', '/activities', '/reports', '/marketing']);
  const navigationTarget = (path: string) => flowAwarePaths.has(path) ? `${path}?flow=${activeFlow}` : path;
  function switchBusinessFlow(nextFlow: 'recruitment' | 'solutions') {
    sessionStorage.setItem('bdcrm-business-flow', nextFlow);
    if (pathname.startsWith('/candidates') && nextFlow === 'solutions') {
      navigate('/clients?flow=solutions&view=accounts');
      return;
    }
    const params = new URLSearchParams(locationSearch);
    params.set('flow', nextFlow);
    if (pathname === '/clients') {
      const view = params.get('view') || 'accounts';
      if (nextFlow === 'recruitment' && ['deals', 'outreach', 'ai-delivery'].includes(view)) params.set('view', 'accounts');
      if (nextFlow === 'solutions' && view === 'candidates') params.set('view', 'accounts');
    }
    if (pathname.startsWith('/candidates') && nextFlow === 'solutions') {
      navigate('/clients?flow=solutions&view=accounts');
      return;
    }
    navigate(`${pathname}?${params.toString()}`);
  }
  const visibleGroups = GROUPS.map(group => ({
    ...group,
    items: group.items.filter(([path]) =>
      ((path !== '/audit' && path !== '/admin') || canAdmin) &&
      (path !== '/candidates' || activeFlow === 'recruitment') &&
      (path !== '/marketing' || ['Administrator', 'BD Lead', 'Marketing', 'Leader'].includes(role)) &&
      (role !== 'Marketing' || path === '/' || path === '/marketing')
    ),
  })).filter(group => group.items.length > 0);

  return <div className="app-shell min-h-screen">
    <aside className={`sidebar fixed inset-y-0 left-0 z-20 flex flex-col text-slate-200 ${menuOpen ? 'sidebar-open' : ''}`}>
      <div className="brand-lockup">
        <div className="brand-mark"><span>bd</span></div>
        <div className="brand-copy"><div>BD<span>CRM</span></div><small>RELATIONSHIP DESK</small></div>
      </div>
      <div className="sidebar-workspace-controls">
        <div className="workspace-chip"><span className="workspace-dot" /> NTT DATA  /  DEMO</div>
        <BusinessFlowSwitch value={activeFlow} ariaLabel="Business workspace" labels={{ recruitment: 'Recruitment', solutions: 'Tech solutions' }} onChange={switchBusinessFlow} />
      </div>

      <nav className="sidebar-nav flex-1 overflow-y-auto" aria-busy={dataLoading}>
        {dataLoading ? <div className="sidebar-loading" aria-label="Loading navigation">{Array.from({length: 8}, (_, index) => <span className="skeleton-shimmer sidebar-skeleton-item" key={index} />)}</div> : visibleGroups.map(group => <section className="nav-group" key={group.label}>
          <div className="nav-caption">{group.label}</div>
          {group.items.map(([path, label, Icon]) =>
            <NavLink end={path === '/'} key={path} to={navigationTarget(path)} onClick={() => setMenuOpen(false)} aria-label={path === '/activities' && overdueCount > 0 ? `${label}, ${overdueCount} overdue follow-up${overdueCount === 1 ? '' : 's'}` : undefined} className={({ isActive }) => `nav-link ${isActive ? 'is-active' : ''}`}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
              {path === '/activities' && overdueCount > 0 && <span className="nav-count" title={`${overdueCount} overdue follow-up${overdueCount === 1 ? '' : 's'}`} aria-label={`${overdueCount} overdue follow-up${overdueCount === 1 ? '' : 's'}`}>{overdueCount}</span>}
            </NavLink>)
          }
        </section>)}
        {!dataLoading && <button className="help-link nav-help-link" onClick={() => setPanel(panel === 'help' ? null : 'help')} aria-expanded={panel === 'help'}><HelpCircle size={16} strokeWidth={1.8} /><span>Help &amp; support</span></button>}
      </nav>

      <div className="sidebar-bottom">
        <button className="sidebar-signout" onClick={signOut}><LogOut size={15}/><span>Sign out</span></button>
        <div className="user-card">
          <div className="avatar">{userName.split(' ').map(s => s[0]).slice(0, 2).join('')}</div>
          <div className="user-meta"><b>{userName}</b><span>{role}</span></div>
        </div>
      </div>
    </aside>
    {menuOpen && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}

    <main className={`main-shell ${pathname === '/' ? 'dashboard-shell' : ''}`}>
      <header className="topbar">
        <button className="mobile-menu-button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={19}/> : <Menu size={19}/>}</button>
        <div className="crumb"><span>BD CRM</span><span className="crumb-slash">/</span><b>{title}</b></div>
        <div className="topbar-tools">
          {role !== 'Marketing' && <div className={`search-wrap relative ${mobileSearchOpen ? 'search-open' : ''}`}><button type="button" className="mobile-search-toggle" aria-label={mobileSearchOpen ? 'Close search' : 'Open search'} aria-expanded={mobileSearchOpen} onClick={() => { setMobileSearchOpen(open => !open); if (mobileSearchOpen) setSearch(''); }}>{mobileSearchOpen ? <X size={17}/> : <Search size={17}/>}</button><Search className="desktop-search-icon" size={16} /><input aria-label="Search CRM" placeholder={pathname === '/' ? 'Search contacts, companies, or activities' : 'Search people, accounts, requirements'} value={search} autoFocus={mobileSearchOpen} onKeyDown={event => { if (event.key === 'Escape') { setMobileSearchOpen(false); setSearch(''); } }} onChange={event => setSearch(event.target.value)} />{searchTerm && <div className="absolute left-0 right-0 top-full z-30 mt-2 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl">{searchContacts.map(contact => <NavLink key={contact.id} to={`/contacts/${contact.id}`} onClick={() => { setSearch(''); setMobileSearchOpen(false); }} className="block rounded-lg px-3 py-2 text-sm hover:bg-slate-50"><b>{contact.fullName}</b><small className="block text-slate-500">Contact · {contact.account}</small></NavLink>)}{searchAccounts.map(account => <NavLink key={account.id} to="/accounts" onClick={() => { setSearch(''); setMobileSearchOpen(false); }} className="block rounded-lg px-3 py-2 text-sm hover:bg-slate-50"><b>{account.name}</b><small className="block text-slate-500">Account</small></NavLink>)}{searchRequirements.map(requirement => <NavLink key={requirement.id} to="/requirements" onClick={() => { setSearch(''); setMobileSearchOpen(false); }} className="block rounded-lg px-3 py-2 text-sm hover:bg-slate-50"><b>{requirement.reqCode} · {requirement.roleTitle}</b><small className="block text-slate-500">Requirement · {requirement.raisedBy}</small></NavLink>)}{!searchContacts.length&&!searchAccounts.length&&!searchRequirements.length&&<div className="px-3 py-2 text-sm text-slate-500">No matching records</div>}</div>}</div>}
          <div className="today-label">{today}</div>
          {pathname === '/' && <NavLink className="dashboard-topbar-calendar" to={`/activities?flow=${activeFlow}&view=calendar`} aria-label="Open calendar" title="Calendar"><CalendarDays size={18}/></NavLink>}
          <NotificationCenter key={`${role}:${userName}`} />
          {pathname === '/' ? <div className="dashboard-topbar-user"><div className="topbar-avatar">{userName.split(' ').map(part=>part[0]).slice(0,2).join('')}</div><span><b>{userName}</b><small>{role}</small></span><ChevronDown size={14}/></div> : <div className="topbar-avatar">{userName[0]}</div>}
        </div>
      </header>
      {apiMode && connectionLost && <div className="connection-lost-banner" role="status"><span><b>Connection interrupted.</b> You can still review information already loaded. Changes may not save until the connection returns. Trying again in 8 seconds.</span><button type="button" onClick={() => void retryConnection()} disabled={retryingConnection}>{retryingConnection ? 'Reconnecting…' : 'Try now'}</button></div>}
      <div className="page-content"><ContentTransition transitionKey={pathname} className="route-content"><Outlet /></ContentTransition></div>
    </main>
    {panel === 'help' && <div className="help-popover-wrap" onClick={event => { if (event.target === event.currentTarget) setPanel(null); }}><section className="help-popover" role="dialog" aria-modal="true" aria-label="Help and support"><button className="help-close" onClick={() => setPanel(null)} aria-label="Close help">×</button><div className="help-icon"><HelpCircle size={20}/></div><div className="import-eyebrow">BD CRM GUIDE</div><h2>How can we help?</h2>{role === 'Marketing' ? <><p>Use Marketing to prepare and track social content through review and performance reporting.</p><ul><li><b>Plan content</b><span>Open the Marketing calendar to create and organize posts.</span></li><li><b>Get approval</b><span>Submit a draft for review. An authorized approver can approve it.</span></li><li><b>Record results</b><span>After publishing manually, enter the post's T+2 or T+7 results.</span></li></ul></> : <><p>Use the sidebar to move between your accounts, contacts, interactions, follow-ups, and open requirements.</p><ul><li><b>Log a conversation</b><span>Open Activities, choose a contact, and save the interaction.</span></li><li><b>Keep work moving</b><span>Complete a follow-up and optionally add the next action.</span></li><li><b>Demo data</b><span>Your demo changes are saved in this browser only.</span></li></ul></>}<button className="btn" onClick={() => setPanel(null)}>Got it</button></section></div>}
  </div>;
}
