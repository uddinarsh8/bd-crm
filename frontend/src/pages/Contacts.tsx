import { FancySelect } from '../components/FancySelect';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageTitle, statusColor, VendorBadge } from '../components/ui';
import DataGrid, { type GridColumn } from '../components/DataGrid';
import { useApp } from '../store/AppContext';
import { accountMatchesFlow, techSolutionAccountNames, type BusinessFlow } from '../utils/businessFlow';
import { LOCATIONS, RELATIONSHIP_STATUSES } from '../types';
import type { Contact, RelationshipStatus } from '../types';
import { formatDate } from '../utils/dateFormat';
import { downloadCsv } from '../utils/csv';
import { ApiError, apiDownload, apiEnabled, apiRequest } from '../utils/api';

const builtInViews = ['All', 'My Contacts', 'Hot Contacts', 'No Activity in 30 Days', 'By Practice'];
interface SavedView { id?: string; name: string; baseView: string; query: string; sort: string; ratingFilter?: string }

export default function Contacts({ flow }: { flow?: BusinessFlow } = {}) {
  const { contacts, setContacts, canEdit, canAdmin, userName, role, addAudit, accounts, requirements, users, refreshFromApi, lookups, notify, dataLoading } = useApp();
  const locations = lookups.Location?.length ? lookups.Location : LOCATIONS;
  const ratings = lookups.RelationshipRating?.length ? lookups.RelationshipRating as RelationshipStatus[] : RELATIONSHIP_STATUSES;
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [view, setView] = useState('All');
  const [gridFilters, setGridFilters] = useState<Record<string,string[]>>(() => { const status = searchParams.get('status'); return status ? {Rating:[status]} as Record<string,string[]> : {} as Record<string,string[]>; });
  const [sort, setSort] = useState('fullName');
  const [showForm, setShowForm] = useState(false);
  const [pendingRatings, setPendingRatings] = useState<Record<string, RelationshipStatus>>({});
  const [pendingOwners, setPendingOwners] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => { if (apiEnabled) return []; try { const stored = JSON.parse(localStorage.getItem('bdcrm-saved-views') || '[]') as Array<string | SavedView>; return stored.filter((item): item is SavedView => typeof item !== 'string'); } catch { return []; } });
  const [draft, setDraft] = useState({ fullName: '', designation: '', account: accounts[0]?.name || 'NTT DATA', vertical: '', reportsTo: '', orgLevel: '', location: 'Bangalore', email: '', phone: '', linkedinUrl: '', source: '', relationshipStatus: 'Cold' as RelationshipStatus, bdOwner: userName, routeViaVendor: false });
  const solutionAccounts = techSolutionAccountNames(accounts, requirements);
  const allowed = contacts.filter(contact => (role !== 'User' || contact.bdOwner === userName) && (!flow || accountMatchesFlow(contact.account, flow, solutionAccounts, requirements)));
  useEffect(() => { if (apiEnabled) void apiRequest<SavedView[]>('/api/contact-views').then(setSavedViews).catch(error => setMessage(error instanceof Error ? error.message : 'Saved views could not be loaded.')); }, []);
  const today = new Date();
  const cutoff = new Date(today); cutoff.setDate(cutoff.getDate() - 30);
  const cutoffDay = cutoff.toISOString().slice(0, 10);
  const viewFiltered = useMemo(() => allowed.filter(contact => {
    const savedView = savedViews.find(item => item.name === view);
    const baseView = savedView?.baseView || view;
    const matchesView = baseView === 'All' || baseView === 'My Contacts' && contact.bdOwner === userName || baseView === 'Hot Contacts' && contact.relationshipStatus === 'Hot' || baseView === 'No Activity in 30 Days' && (!contact.lastContact || contact.lastContact < cutoffDay) || baseView === 'By Practice' && (!savedView?.query || contact.vertical.toLowerCase().includes(savedView.query.toLowerCase()));
    return matchesView;
  }).sort((a, b) => { const savedSort = savedViews.find(item => item.name === view)?.sort || sort; return String(a[savedSort as keyof Contact] || '').localeCompare(String(b[savedSort as keyof Contact] || '')); }), [allowed, view, userName, cutoffDay, savedViews, sort]);
  const filtered = useMemo(() => viewFiltered.filter(contact => {
    const searchable = `${contact.fullName} ${contact.designation} ${contact.account} ${contact.vertical} ${contact.location} ${contact.email} ${contact.stakeholderId}`.toLowerCase();
    if (!searchable.includes(query.toLowerCase())) return false;
    const values:Record<string,string>={Account:contact.account,Rating:contact.relationshipStatus,'BD Owner':contact.bdOwner};
    return Object.entries(gridFilters).every(([group,selected])=>!selected.length||selected.includes(values[group]||''));
  }),[viewFiltered,query,gridFilters]);

  async function saveView(event: React.FormEvent) {
    event.preventDefault();
    const name = viewName.trim();
    if (!name) { notify('Enter a name for this view.', 'error'); return; }
    const previous = savedViews.find(item => item.name === name);
    const nextView: SavedView = { ...previous, name, baseView: previous?.baseView || (savedViews.some(item => item.name === view) ? savedViews.find(item => item.name === view)!.baseView : view), query, sort, ratingFilter: gridFilters.Rating?.[0] || '' };
    if (apiEnabled) {
      try {
        const saved = await apiRequest<SavedView>(previous?.id ? `/api/contact-views/${previous.id}` : '/api/contact-views', { method: previous?.id ? 'PUT' : 'POST', body: JSON.stringify(nextView) });
        const next = [...savedViews.filter(item => item.name !== name), saved]; setSavedViews(next); setView(name); setMessage('Saved view is available in your account.'); setSaveViewOpen(false); setViewName(''); notify('View saved.');
      } catch (error) { const message = error instanceof Error ? error.message : 'Saved view could not be stored.'; setMessage(message); notify(message, 'error'); }
      return;
    }
    const next = [...savedViews.filter(item => item.name !== name), nextView];
    try { localStorage.setItem('bdcrm-saved-views', JSON.stringify(next)); setSavedViews(next); setView(name); setSaveViewOpen(false); setViewName(''); notify('View saved in this browser.'); }
    catch { notify('This browser could not save the view. Check its storage settings.', 'error'); }
  }

  async function deleteSavedView(item: SavedView) {
    if (apiEnabled && item.id) {
      try { await apiRequest(`/api/contact-views/${item.id}`, { method: 'DELETE' }); }
      catch (error) { setMessage(error instanceof Error ? error.message : 'Saved view could not be deleted.'); return; }
    }
    const next = savedViews.filter(view => view.name !== item.name); setSavedViews(next);
    if (!apiEnabled) localStorage.setItem('bdcrm-saved-views', JSON.stringify(next));
    if (view === item.name) { setView('All'); setQuery(''); setGridFilters({}); }
  }

  async function createContact(event: React.FormEvent) {
    event.preventDefault();
    const duplicate = contacts.find(contact => (draft.email && contact.email.toLowerCase() === draft.email.trim().toLowerCase()) || (contact.account === draft.account && contact.fullName.trim().toLowerCase() === draft.fullName.trim().toLowerCase() && contact.reportsTo === draft.reportsTo));
    const allowPossibleDuplicate = Boolean(duplicate && window.confirm(`Possible duplicate found: ${duplicate.fullName} (${duplicate.stakeholderId}). Save this contact anyway?`));
    if (duplicate && !allowPossibleDuplicate) return;
    if (apiEnabled) {
      const accountId = accounts.find(account => account.name === draft.account)?.id;
      const reportsToId = contacts.find(contact => contact.fullName === draft.reportsTo)?.id;
      if (!accountId) { setMessage('Choose an account that exists in the shared CRM.'); return; }
      try {
        const payload = { accountId, fullName: draft.fullName, designation: draft.designation || null, practice: draft.vertical || null, location: draft.location, email: draft.email || null, phone: draft.phone || null, linkedinUrl: draft.linkedinUrl || null, source: draft.source || null, relationshipRating: draft.relationshipStatus, ownerId: users.find(user => user.name === draft.bdOwner)?.id ?? null, reportsToId: reportsToId || null, routeViaVendorManagement: draft.routeViaVendor, allowPossibleDuplicate };
        try { await apiRequest('/api/contacts', { method: 'POST', body: JSON.stringify(payload) }); }
        catch (error) {
          if (!(error instanceof ApiError) || error.payload.duplicateWarning !== true || !window.confirm(error.message)) throw error;
          await apiRequest('/api/contacts', { method: 'POST', body: JSON.stringify({ ...payload, allowPossibleDuplicate: true }) });
        }
        await refreshFromApi(); setShowForm(false); setMessage('Contact added to the shared CRM.');
        setDraft(current => ({ ...current, fullName: '', email: '', phone: '', designation: '', vertical: '', reportsTo: '' }));
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Contact could not be saved.'); }
      return;
    }
    const contact: Contact = { ...draft, id: `c-${Date.now()}`, stakeholderId: `SH-${String(contacts.length + 1).padStart(4, '0')}`, highestStage: 'Mapped', lastContact: '', lastDiscussionTopic: '', nextAction: '', nextFollowUp: '', createdAt: new Date().toISOString().slice(0, 10), updatedAt: new Date().toISOString().slice(0, 10) };
    setContacts(previous => [contact, ...previous]);
    addAudit({ action: 'Contact created', entityType: 'Contact', recordId: contact.stakeholderId, newValue: JSON.stringify({ fullName: contact.fullName, account: contact.account, owner: contact.bdOwner, possibleDuplicateOverride: allowPossibleDuplicate }) });
    setShowForm(false); setMessage('Contact added. This demo saves it in this browser.'); setDraft(current => ({ ...current, fullName: '', email: '', phone: '', designation: '', vertical: '', reportsTo: '' }));
  }

  async function updateRating(contact: Contact, status: RelationshipStatus): Promise<boolean> {
    if (status === contact.relationshipStatus) return true;
    if (apiEnabled) {
      try {
        await apiRequest(`/api/contacts/${contact.id}`, { method: 'PATCH', body: JSON.stringify({ accountId: accounts.find(item => item.name === contact.account)?.id, fullName: contact.fullName, designation: contact.designation, practice: contact.vertical, location: contact.location, email: contact.email || null, phone: contact.phone || null, linkedinUrl: contact.linkedinUrl || null, source: contact.source || null, relationshipRating: status, ownerId: users.find(user => user.name === contact.bdOwner)?.id ?? null, reportsToId: contacts.find(item => item.fullName === contact.reportsTo)?.id ?? null, routeViaVendorManagement: contact.routeViaVendor, expectedAnnualValue: contact.expectedAnnualValue ?? null, annualTarget: contact.annualTarget ?? null }) });
        await refreshFromApi(); return true;
      } catch (error) { window.alert(error instanceof Error ? error.message : 'Rating could not be saved.'); return false; }
    }
    setContacts(previous => previous.map(item => item.id === contact.id ? { ...item, relationshipStatus: status } : item));
    addAudit({ action: 'Relationship rating changed', entityType: 'Contact', recordId: contact.stakeholderId, previousValue: contact.relationshipStatus, newValue: status });
    return true;
  }

  async function updateOwner(contact: Contact, owner: string): Promise<boolean> {
    if (owner === contact.bdOwner) return true;
    if (apiEnabled) {
      const ownerId = users.find(user => user.name === owner)?.id;
      if (!ownerId) { window.alert('Create this team member in Administration before assigning contacts.'); return false; }
      try { await apiRequest(`/api/contacts/${contact.id}`, { method: 'PATCH', body: JSON.stringify({ accountId: accounts.find(item => item.name === contact.account)?.id, fullName: contact.fullName, designation: contact.designation, practice: contact.vertical, location: contact.location, email: contact.email || null, phone: contact.phone || null, linkedinUrl: contact.linkedinUrl || null, source: contact.source || null, relationshipRating: contact.relationshipStatus, ownerId, reportsToId: contacts.find(item => item.fullName === contact.reportsTo)?.id ?? null, routeViaVendorManagement: contact.routeViaVendor, expectedAnnualValue: contact.expectedAnnualValue ?? null, annualTarget: contact.annualTarget ?? null }) }); await refreshFromApi(); return true; }
      catch (error) { window.alert(error instanceof Error ? error.message : 'Owner could not be changed.'); return false; }
    }
    setContacts(previous => previous.map(item => item.id === contact.id ? { ...item, bdOwner: owner } : item));
    addAudit({ action: 'Contact owner change', entityType: 'Contact', recordId: contact.stakeholderId, previousValue: contact.bdOwner, newValue: owner });
    return true;
  }

  async function exportContacts() {
    if (apiEnabled) { try { await apiDownload('/api/exports/contacts.csv', 'bd-crm-contacts.csv'); } catch (error) { window.alert(error instanceof Error ? error.message : 'Export could not be downloaded.'); } return; }
    const rows = filtered.map(contact => ({ StakeholderID: contact.stakeholderId, FullName: contact.fullName, Account: contact.account, Designation: contact.designation, Practice: contact.vertical, Location: contact.location, RelationshipRating: contact.relationshipStatus, Owner: contact.bdOwner, Email: contact.email, LastContact: contact.lastContact, NextFollowUp: contact.nextFollowUp }));
    if (downloadCsv('bd-crm-contacts.csv', rows)) { addAudit({ action: 'Contact list exported', entityType: 'Contact', recordId: `${rows.length} rows` }); notify(`Exported ${rows.length} contacts.`); }
  }

  const stakeholderColumns: GridColumn<Contact>[] = [
    {id:'stakeholderId',label:'Stakeholder ID',render:contact=>contact.stakeholderId,sortValue:contact=>contact.stakeholderId,searchable:contact=>contact.stakeholderId},
    {id:'name',label:'Full Name',render:contact=><span className="font-medium"><Link className="text-primary" to={`/contacts/${contact.id}`}>{contact.fullName}</Link>{contact.routeViaVendor&&<VendorBadge/>}</span>,sortValue:contact=>contact.fullName,searchable:contact=>contact.fullName},
    {id:'designation',label:'Designation',render:contact=>contact.designation||'—',sortValue:contact=>contact.designation,searchable:contact=>contact.designation},
    {id:'account',label:'Account',render:contact=>contact.account,sortValue:contact=>contact.account,searchable:contact=>contact.account,filter:{group:'Account',value:contact=>contact.account}},
    {id:'practice',label:'Practice',render:contact=>contact.vertical||'—',sortValue:contact=>contact.vertical,searchable:contact=>contact.vertical},
    {id:'location',label:'Location',render:contact=>contact.location,sortValue:contact=>contact.location,searchable:contact=>contact.location},
    {id:'rating',label:'Rating',render:contact=>canEdit?<div className="flex flex-wrap items-center gap-1"><FancySelect aria-label={`Pending rating for ${contact.fullName}`} className={`badge ${statusColor(pendingRatings[contact.id]||contact.relationshipStatus)}`} value={pendingRatings[contact.id]||contact.relationshipStatus} onChange={event=>setPendingRatings(current=>({...current,[contact.id]:event.target.value as RelationshipStatus}))}>{ratings.map(status=><option key={status}>{status}</option>)}</FancySelect>{pendingRatings[contact.id]&&pendingRatings[contact.id]!==contact.relationshipStatus&&<button type="button" className="btn-secondary !px-2 !py-1 text-xs" onClick={async()=>{if(await updateRating(contact,pendingRatings[contact.id]))setPendingRatings(current=>{const next={...current};delete next[contact.id];return next})}}>Save</button>}</div>:<span className={`badge ${statusColor(contact.relationshipStatus)}`}>{contact.relationshipStatus}</span>,sortValue:contact=>contact.relationshipStatus,filter:{group:'Rating',value:contact=>contact.relationshipStatus}},
    {id:'owner',label:'BD Owner',render:contact=>canAdmin||role==='BD Lead'?<div className="flex flex-wrap items-center gap-1"><FancySelect aria-label={`Pending BD owner for ${contact.fullName}`} className="input min-w-36" value={pendingOwners[contact.id]||contact.bdOwner} onChange={event=>setPendingOwners(current=>({...current,[contact.id]:event.target.value}))}>{[...new Set(users.filter(user=>user.isActive).map(user=>user.name).concat(contacts.map(item=>item.bdOwner)))].map(owner=><option key={owner}>{owner}</option>)}</FancySelect>{pendingOwners[contact.id]&&pendingOwners[contact.id]!==contact.bdOwner&&<button type="button" className="btn-secondary !px-2 !py-1 text-xs" onClick={async()=>{if(await updateOwner(contact,pendingOwners[contact.id]))setPendingOwners(current=>{const next={...current};delete next[contact.id];return next})}}>Save</button>}</div>:contact.bdOwner,sortValue:contact=>contact.bdOwner,filter:{group:'BD Owner',value:contact=>contact.bdOwner}},
    {id:'lastContact',label:'Last Contact',render:contact=>contact.lastContact||'—',sortValue:contact=>contact.lastContact||''},
    {id:'nextFollowUp',label:'Next Follow-up',render:contact=>contact.nextFollowUp||'—',sortValue:contact=>contact.nextFollowUp||''},
  ];

  const viewNames = [...builtInViews, ...savedViews.map(item => item.name)];
  return <div><PageTitle title="Contacts" sub="Search, filter, save views, and maintain stakeholder records." action={canEdit && <button className="btn" onClick={() => { setMessage(''); setShowForm(true); }}>+ Add stakeholder</button>} />
    {message && <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">{message}</div>}
    {showForm && <div className="modal-backdrop fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={event=>{if(event.target===event.currentTarget)setShowForm(false)}}><form role="dialog" aria-modal="true" aria-label="Add stakeholder" className="modal-card stakeholder-create-modal grid max-h-[90vh] w-full max-w-5xl gap-4 overflow-y-auto p-6 md:grid-cols-3" onSubmit={createContact}><div className="md:col-span-3"><h2 className="font-semibold">Add stakeholder</h2><p className="text-xs text-muted">Add a client contact, choose their company, and assign a relationship owner. Required: name, company, location, relationship rating, and owner.</p></div>
      <label className="field-label">Full name<input className="input" required placeholder="e.g. Ananya Iyer" value={draft.fullName} onChange={event => setDraft({ ...draft, fullName: event.target.value })} /></label>
      <label className="field-label stakeholder-select-field">Company<FancySelect className="input" required value={draft.account} onChange={event => setDraft({ ...draft, account: event.target.value })}>{accounts.length === 0 && <option value="">No companies available</option>}{accounts.map(account => <option key={account.id}>{account.name}</option>)}</FancySelect></label>
      <label className="field-label">Designation<input className="input" placeholder="e.g. Director" value={draft.designation} onChange={event => setDraft({ ...draft, designation: event.target.value })} /></label>
      <label className="field-label">Practice area<input className="input" placeholder="e.g. Cloud services" value={draft.vertical} onChange={event => setDraft({ ...draft, vertical: event.target.value })} /></label>
      <label className="field-label stakeholder-select-field">Location<FancySelect className="input" required value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })}>{locations.map(location => <option key={location}>{location}</option>)}</FancySelect></label>
      <label className="field-label">Email<input className="input" placeholder="name@company.com" type="email" value={draft.email} onChange={event => setDraft({ ...draft, email: event.target.value })} /></label>
      <label className="field-label">Phone<input className="input" placeholder="Phone number" value={draft.phone} onChange={event => setDraft({ ...draft, phone: event.target.value })} /></label>
      <label className="field-label">LinkedIn profile URL<input className="input" placeholder="https://linkedin.com/in/..." type="url" value={draft.linkedinUrl} onChange={event => setDraft({ ...draft, linkedinUrl: event.target.value })} /></label>
      <label className="field-label">Lead source<input className="input" placeholder="Referral, email, social media" value={draft.source} onChange={event => setDraft({ ...draft, source: event.target.value })} /></label>
      <label className="field-label stakeholder-select-field">Relationship warmth<FancySelect className="input" value={draft.relationshipStatus} onChange={event => setDraft({ ...draft, relationshipStatus: event.target.value as RelationshipStatus })}>{ratings.map(status => <option key={status}>{status}</option>)}</FancySelect><small>How established is this client relationship?</small></label>
      <label className="field-label stakeholder-select-field">Reports to (manager)<FancySelect className="input" value={draft.reportsTo} onChange={event => setDraft({ ...draft, reportsTo: event.target.value })}><option value="">No manager / top of branch</option>{contacts.filter(contact=>contact.account===draft.account).map(contact => <option key={contact.id}>{contact.fullName}</option>)}</FancySelect></label>
      <label className="field-label stakeholder-select-field">Relationship owner<FancySelect className="input" disabled={!(canAdmin || role === 'BD Lead')} value={draft.bdOwner} onChange={event => setDraft({ ...draft, bdOwner: event.target.value })}>{[...new Set(users.filter(user => user.isActive).map(user => user.name).concat(contacts.map(contact => contact.bdOwner), userName))].map(owner => <option key={owner}>{owner}</option>)}</FancySelect><small>CRM teammate responsible for this contact.</small></label>
      <label className="stakeholder-vendor-option"><input type="checkbox" checked={draft.routeViaVendor} onChange={event => setDraft({ ...draft, routeViaVendor: event.target.checked })} /><span><b>Vendor managed</b><small>Route this relationship through vendor management.</small></span></label>
      <div className="flex gap-2 md:col-span-3"><button className="btn">Save stakeholder</button><button className="btn-ghost" type="button" onClick={() => setShowForm(false)}>Cancel</button></div>
    </form></div>}
    <div className="mb-3 flex justify-end"><button className="btn-ghost" onClick={exportContacts}>Export CSV</button></div>
    <DataGrid tableId="stakeholders" rows={viewFiltered} columns={stakeholderColumns} loading={dataLoading} statusLabel="Filter" statusGroups={['Account','Rating','BD Owner']} searchValue={query} onSearchValueChange={setQuery} filterValues={gridFilters} onFilterValuesChange={setGridFilters} emptyText="No contacts match this view." />
    {saveViewOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSaveViewOpen(false); }}><form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="save-view-title" onSubmit={saveView}><div className="modal-heading"><div><div className="import-eyebrow">CONTACTS</div><h2 id="save-view-title">Save this view</h2></div><button type="button" className="icon-button" aria-label="Close" onClick={() => setSaveViewOpen(false)}>×</button></div><p className="text-sm text-muted">Save the current search, filters, and sort order for quick access.</p><label className="block text-sm font-medium">View name<input className="input mt-2 w-full" autoFocus value={viewName} onChange={event => setViewName(event.target.value)} placeholder="e.g. Hot accounts in Mumbai" maxLength={50} required /></label><div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setSaveViewOpen(false)}>Cancel</button><button className="btn" type="submit">Save view</button></div></form></div>}
  </div>;
}
