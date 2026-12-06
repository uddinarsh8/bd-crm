import { useEffect, useMemo, useState } from 'react';
import { Bell, Check, Clock3, ExternalLink, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { apiEnabled, apiRequest } from '../utils/api';
import { formatDateTime } from '../utils/dateFormat';

type Kind = 'Needs you' | 'Alerts' | 'Updates';
type Item = { id: string; kind: Kind; title: string; detail: string; href: string; at: string; severity?: 'High' | 'Medium' | 'Low'; waiting?: string };
type Post = { id: string; topic?: string; title?: string; status?: string; owner?: string; updatedAt?: string; date?: string };
type SavedState = { read: string[]; snoozed: Record<string, string> };
const TABS = ['All', 'Needs you', 'Alerts', 'Updates'] as const;
const STORE = 'bdcrm-notification-state-v1';
// TODO: notifications are derived from already-loaded CRM data for this demo.
// Move to server-side notifications only after the API/auth model is agreed.
const localToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayDiff = (date: string) => Math.max(1, Math.floor((Date.parse(`${localToday()}T00:00:00+05:30`) - Date.parse(`${date}T00:00:00+05:30`)) / 86400000));

export default function NotificationCenter() {
  const { role, userName, tasks, contacts, activities, requirements, auditEntries, notify } = useApp();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>('All');
  const [posts, setPosts] = useState<Post[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [saved, setSaved] = useState<SavedState>(() => {
    try { return JSON.parse(localStorage.getItem(STORE) || '{}')[`${role}:${userName}`] || { read: [], snoozed: {} }; }
    catch { return { read: [], snoozed: {} }; }
  });
  const stateKey = `${role}:${userName}`;
  const today = localToday();

  async function loadPosts() {
    try {
      setLoadError(false);
      if (apiEnabled) setPosts(await apiRequest<Post[]>('/api/marketing/posts'));
      else {
        const raw = JSON.parse(localStorage.getItem('bdcrm-gostack-mvp-v1') || '{}');
        setPosts(Array.isArray(raw.posts) ? raw.posts : []);
      }
    } catch { setLoadError(true); }
  }
  useEffect(() => { void loadPosts(); }, [role]);
  useEffect(() => {
    try { const all = JSON.parse(localStorage.getItem(STORE) || '{}'); all[stateKey] = saved; localStorage.setItem(STORE, JSON.stringify(all)); }
    catch { /* Notifications remain usable if browser storage is unavailable. */ }
  }, [saved, stateKey]);
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, []);

  const items = useMemo(() => {
    const result: Item[] = [];
    const permittedTasks = role === 'User' ? tasks.filter(task => task.owner === userName) : tasks;
    permittedTasks.filter(task => task.status !== 'Completed' && task.dueDate < today).forEach(task => {
      const contact = contacts.find(row => row.id === task.contactId);
      result.push({ id: `task:${task.id}`, kind: 'Needs you', title: 'Overdue follow-up', detail: `${task.title} · ${contact?.fullName || 'Contact'} · ${contact?.account || 'Account'}`, href: '/activities?view=follow-ups', at: `${task.dueDate}T09:00:00+05:30`, waiting: `Waiting ${dayDiff(task.dueDate)} day${dayDiff(task.dueDate) === 1 ? '' : 's'}` });
    });
    if (role === 'BD Lead' || role === 'Leader') posts.filter(post => post.status === 'In review').forEach(post => result.push({ id: `approval:${post.id}`, kind: 'Needs you', title: 'Post needs your approval', detail: post.topic || post.title || 'Marketing post', href: '/marketing?view=marketing', at: post.updatedAt || post.date || new Date().toISOString(), waiting: 'Awaiting review' }));
    if (role !== 'User' && role !== 'Marketing') {
      // TODO: confirm event-to-severity rules with the team; until then alerts default to Medium,
      // while imports with rejected rows remain High as requested.
      requirements.filter(row => row.status === 'On Hold').forEach(row => result.push({ id: `hold:${row.id}`, kind: 'Alerts', title: 'Requirement on hold', detail: `${row.roleTitle} · ${row.account}`, href: '/clients?view=requirements', at: row.dateReceived || new Date().toISOString(), severity: 'Medium' }));
      if (role === 'Administrator' || role === 'BD Lead') auditEntries.forEach(entry => {
        const text = `${entry.action} ${entry.entityType} ${entry.newValue || ''}`;
        if (/import/i.test(text) && /reject|fail/i.test(text)) result.push({ id: `audit:${entry.id}`, kind: 'Alerts', title: 'Import finished with rejected rows', detail: entry.action, href: '/clients?view=import', at: entry.timestamp, severity: 'High' });
        else if (/marketing|post/i.test(text) && /status|approv|publish|schedule/i.test(text)) result.push({ id: `audit:${entry.id}`, kind: 'Alerts', title: 'Marketing post status changed', detail: entry.action, href: '/marketing?view=marketing', at: entry.timestamp, severity: 'Medium' });
      });
    }
    if (role !== 'Marketing') {
      const allowedContactIds = new Set(contacts.filter(contact => role !== 'User' || contact.bdOwner === userName).map(contact => contact.id));
      activities.filter(activity => activity.contactIds.some(id => allowedContactIds.has(id)) && (role !== 'User' || activity.loggedBy === userName)).slice(0, 12).forEach(activity => result.push({ id: `activity:${activity.id}`, kind: 'Updates', title: 'Interaction logged', detail: `${activity.loggedBy} · ${activity.type} · ${activity.summary}`, href: `/activities?edit=${encodeURIComponent(activity.id)}`, at: `${activity.date}T${activity.time || '09:00'}:00+05:30` }));
    }
    posts.filter(post => post.status === 'Published' && (role !== 'Marketing' || !post.owner || post.owner === userName)).forEach(post => result.push({ id: `published:${post.id}`, kind: 'Updates', title: 'Post published', detail: post.topic || post.title || 'Marketing post', href: '/marketing?view=marketing', at: post.updatedAt || post.date || new Date().toISOString() }));
    if (role === 'Administrator' || role === 'BD Lead' || role === 'Leader') auditEntries.filter(entry => /candidate/i.test(entry.entityType) && /stage|move/i.test(entry.action)).forEach(entry => result.push({ id: `candidate:${entry.id}`, kind: 'Updates', title: 'Candidate stage changed', detail: entry.action, href: '/candidates?view=pipeline', at: entry.timestamp }));
    return result.sort((a, b) => b.at.localeCompare(a.at));
  }, [role, userName, tasks, contacts, activities, requirements, auditEntries, posts, today]);

  const activeItems = items.filter(item => !saved.snoozed[item.id] || Date.parse(saved.snoozed[item.id]) <= Date.now());
  const snoozedItems = items.filter(item => saved.snoozed[item.id] && Date.parse(saved.snoozed[item.id]) > Date.now());
  const filtered = activeItems.filter(item => tab === 'All' || item.kind === tab);
  const unread = activeItems.filter(item => !saved.read.includes(item.id)).length;
  const counts = Object.fromEntries(TABS.map(name => [name, name === 'All' ? activeItems.length : activeItems.filter(item => item.kind === name).length])) as Record<(typeof TABS)[number], number>;
  function markRead(id: string) { setSaved(current => ({ ...current, read: [...new Set([...current.read, id])] })); notify('Marked as read.'); }
  function markAllRead() { setSaved(current => ({ ...current, read: [...new Set([...current.read, ...activeItems.map(item => item.id)])] })); notify('All notifications marked as read.'); }
  function snooze(id: string) { const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(0, 0, 0, 0); setSaved(current => ({ ...current, snoozed: { ...current.snoozed, [id]: tomorrow.toISOString() } })); notify('Notification snoozed until tomorrow.'); }

  return <div className="relative"><button className="icon-button notification-button" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen(value => !value)}><Bell size={18}/>{unread > 0 && <span className="notification-badge">{unread > 99 ? '99+' : unread}</span>}</button>{open && <section className="notification-panel utility-popover" aria-label="Notifications"><header className="notification-panel-head"><div><b>Notifications</b>{unread > 0 && <span className="notification-new-count">{unread} new</span>}</div><button className="notification-mark-all" onClick={markAllRead}>Mark all read</button></header><nav className="notification-tabs" aria-label="Notification types">{TABS.map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name === 'Needs you' ? 'Needs you' : name}<span>{counts[name]}</span></button>)}</nav>{loadError && <div className="notification-retry"><span>Couldn't load updates. Retry?</span><button onClick={() => void loadPosts()}><RefreshCw size={13}/> Retry</button></div>}<div className="notification-list">{filtered.length ? filtered.map(item => <article key={item.id} className={`notification-item ${saved.read.includes(item.id) ? 'is-read' : ''}`}><span className="notification-unread-dot" aria-hidden="true"/>{item.kind === 'Alerts' && <span className="notification-severity">{item.severity || 'Medium'}</span>}<Link to={item.href} onClick={() => { markRead(item.id); setOpen(false); }}><b>{item.title}</b><small>{item.detail}</small><time>{item.waiting || formatDateTime(item.at)}</time></Link><button className="notification-snooze" aria-label={`Snooze ${item.title} until tomorrow`} title="Snooze until tomorrow" onClick={() => snooze(item.id)}><Clock3 size={14}/></button></article>) : <p className="notification-empty">{tab === 'Needs you' ? 'Nothing needs you right now. New follow-ups and approvals will appear here.' : tab === 'Alerts' ? 'No alerts right now. Important system updates will appear here.' : tab === 'Updates' ? 'No team updates yet. New activity will appear here.' : 'You’re all caught up. New notifications will appear here.'}</p>}</div>{snoozedItems.length > 0 && <details className="notification-snoozed"><summary>Snoozed ({snoozedItems.length})</summary>{snoozedItems.map(item => <Link key={item.id} to={item.href} onClick={() => { setOpen(false); markRead(item.id); }}><Clock3 size={13}/>{item.title} · Open Activity</Link>)}</details>}</section>}</div>;
}
