import { FancySelect } from '../components/FancySelect';
import { useEffect, useState } from 'react';
import { PageTitle } from '../components/ui';
import DataGrid, { type GridColumn } from '../components/DataGrid';
import { useApp } from '../store/AppContext';
import { apiEnabled, apiRequest } from '../utils/api';

type ApiUser = { id: string; email: string; fullName: string; role: string; isActive: boolean; mustChangePassword: boolean };
const roles = ['Administrator', 'BDLead', 'User', 'Leader', 'Marketing'];

export default function AdminPage() {
  const { canAdmin, users, contacts, setUsers } = useApp();
  const [apiUsers, setApiUsers] = useState<ApiUser[]>([]);
  const [recipients, setRecipients] = useState(''); const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [role, setRole] = useState('User');
  const [notificationStatus, setNotificationStatus] = useState<{ emailConfigured: boolean; dailySummary: string; weeklySummary: string } | null>(null);
  const [message, setMessage] = useState('');
  const [usersLoading, setUsersLoading] = useState(apiEnabled);
  async function load() {
    if (!apiEnabled) return;
    setUsersLoading(true);
    try {
      const [people, recipientData, notificationInfo] = await Promise.all([
        apiRequest<ApiUser[]>('/api/admin/users'), apiRequest<{ emails: string[] }>('/api/admin/notification-recipients'), apiRequest<{ emailConfigured: boolean; dailySummary: string; weeklySummary: string }>('/api/admin/notification-status'),
      ]);
      setApiUsers(people); setUsers(people.map(user => ({ id: user.id, email: user.email, name: user.fullName, role: (user.role === 'BDLead' ? 'BD Lead' : user.role) as 'Administrator' | 'BD Lead' | 'User' | 'Leader', isActive: user.isActive }))); setRecipients(recipientData.emails.join(', ')); setNotificationStatus(notificationInfo);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Administration data could not be loaded.'); }
    finally { setUsersLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  if (!canAdmin) return <section className="card p-6"><h1 className="text-xl font-semibold">Administrator access required</h1><p className="mt-2 text-muted">Only administrators can manage CRM users and shared settings.</p></section>;

  async function createUser(event: React.FormEvent) {
    event.preventDefault();
    try { const created = await apiRequest<{ resetLinkSent: boolean }>('/api/admin/users', { method: 'POST', body: JSON.stringify({ email, fullName: name, role }) }); setMessage(created.resetLinkSent ? 'User created and setup link emailed.' : 'User created, but setup email was not sent. Configure SMTP before the new user signs in.'); setName(''); setEmail(''); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not create user.'); }
  }
  async function updateUser(user: ApiUser, patch: Partial<Pick<ApiUser, 'role' | 'isActive'>>) {
    try { await apiRequest(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(patch) }); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update user.'); }
  }
  async function resetPassword(user: ApiUser) {
    try { const result = await apiRequest<{ message: string }>(`/api/admin/users/${user.id}/reset-password`, { method: 'POST' }); setMessage(result.message); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not send a password setup link.'); }
  }
  async function saveRecipients(event: React.FormEvent) {
    event.preventDefault();
    try { await apiRequest('/api/admin/notification-recipients', { method: 'PUT', body: JSON.stringify({ emails: recipients.split(/[;,\n]/).map(item => item.trim()).filter(Boolean) }) }); setMessage('Weekly leadership report recipients saved.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save recipients.'); }
  }
  async function sendWeeklyReport() {
    try { const result = await apiRequest<{ sent: number; weekStart: string }>('/api/admin/weekly-report/send', { method: 'POST' }); setMessage(`Weekly leadership report sent to ${result.sent} recipient${result.sent === 1 ? '' : 's'}.`); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not send the weekly report.'); }
  }

  const userColumns: GridColumn<ApiUser>[] = [
    {id:'name',label:'Name',render:user=>user.fullName,sortValue:user=>user.fullName,searchable:user=>user.fullName},
    {id:'email',label:'Email',render:user=>user.email,sortValue:user=>user.email,searchable:user=>user.email},
    {id:'role',label:'Role',render:user=><FancySelect className="input" aria-label={`Role for ${user.fullName}`} value={user.role} onChange={event=>void updateUser(user,{role:event.target.value})}>{roles.map(item=><option key={item} value={item}>{item==='BDLead'?'BD Lead':item}</option>)}</FancySelect>,sortValue:user=>user.role},
    {id:'access',label:'Access',render:user=>user.isActive?'Active':'Inactive',sortValue:user=>user.isActive?'Active':'Inactive',filter:{group:'Access',value:user=>user.isActive?'Active':'Inactive'}},
  ];

  if (!apiEnabled) {
    const team = Array.from(new Set(contacts.map(contact => contact.bdOwner)));
    return <div className="space-y-4"><PageTitle title="Administration" sub="Demo sample only. Connect the FastAPI service to manage shared users."/><section className="card p-5"><h2 className="font-semibold">Demo personas</h2><div className="mt-3 grid gap-2 sm:grid-cols-2">{users.map(user=><div className="rounded-lg border p-3" key={user.email}><b>{user.name}</b><p className="text-sm text-muted">{user.email} · {user.role}</p></div>)}</div><p className="mt-4 text-sm text-muted">{team.length} BD owners are present in the sample data.</p></section></div>;
  }

  return <div className="space-y-4"><PageTitle title="Administration" sub="Manage access and leadership report recipients."/>{message&&<p role="status" className="rounded-lg border p-3 text-sm">{message}</p>}
    <form id="add-team-member" onSubmit={createUser} className="card grid gap-3 p-5 md:grid-cols-4"><div className="md:col-span-4"><h2 className="font-semibold">Add a team member</h2><p className="text-xs text-muted">They receive a one-time password setup link that expires in 30 minutes.</p></div><label className="text-sm text-muted">Full name<input className="input mt-1" required placeholder="e.g. Rohan Mehta" value={name} onChange={event=>setName(event.target.value)}/></label><label className="text-sm text-muted">Work email<input className="input mt-1" type="email" required placeholder="name@company.com" value={email} onChange={event=>setEmail(event.target.value)}/></label><label className="text-sm text-muted">Role<FancySelect className="input mt-1" value={role} onChange={event=>setRole(event.target.value)}>{roles.map(item=><option key={item} value={item}>{item==='BDLead'?'BD Lead':item}</option>)}</FancySelect></label><button className="btn self-end">Create user</button></form>
    <section className="space-y-2"><h2 className="px-1 font-semibold">Users and role access</h2><DataGrid tableId="administration-users" rows={apiUsers} columns={userColumns} loading={usersLoading} statusLabel="Filter" statusGroups={['Access']} addLabel="Add team member" onAdd={()=>document.getElementById('add-team-member')?.scrollIntoView({behavior:'smooth',block:'center'})} emptyText="No team members are available." rowActions={user=><><button type="button" onClick={()=>{if(user.isActive&&!window.confirm('Deactivate this user?'))return;void updateUser(user,{isActive:!user.isActive})}}>{user.isActive?'Deactivate user':'Activate user'}</button><button type="button" disabled={!user.isActive} onClick={()=>void resetPassword(user)}>Send reset link</button></>} /></section>
    <div className="grid gap-4">
      <section className="card p-5"><h2 className="font-semibold">Email notifications</h2><p className="mt-1 text-sm text-muted">Daily team summary: {notificationStatus?.dailySummary ?? '09:00 Asia/Kolkata'}. Leadership digest: {notificationStatus?.weeklySummary ?? 'Monday 09:00 Asia/Kolkata'}.</p><p className={`mt-2 text-sm ${notificationStatus?.emailConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>{notificationStatus?.emailConfigured ? 'Email provider is configured.' : 'Email is not connected yet. Ask your IT team to connect the company’s email account. Daily team summaries and the Monday digest can then be sent.'}</p><form onSubmit={saveRecipients}><label className="mt-3 block text-sm">Leadership digest recipients<textarea className="input mt-1 min-h-28" value={recipients} onChange={event=>setRecipients(event.target.value)} placeholder="leader@company.com, director@company.com"/></label><div className="mt-3 flex flex-wrap gap-2"><button className="btn">Save recipients</button><button type="button" className="btn-secondary" onClick={()=>void sendWeeklyReport()}>Send report now</button></div></form></section></div>
  </div>;
}
