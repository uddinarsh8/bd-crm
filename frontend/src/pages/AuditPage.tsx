import { useEffect, useMemo, useState } from 'react';
import { PageTitle } from '../components/ui';
import DataGrid, { type GridColumn } from '../components/DataGrid';
import { useApp } from '../store/AppContext';
import { apiEnabled, apiRequest } from '../utils/api';
import { formatDateTime } from '../utils/dateFormat';

const labelFor = (key: string) => ({ relationshipStatus: 'Rating', relationshipRating: 'Rating', bdOwner: 'Owner', owner: 'Owner', nextFollowUpAt: 'Next follow-up', nextAction: 'Next action', status: 'Status', fullName: 'Name', candidateName: 'Candidate', positionsRequested: 'Positions requested', meetingLevel: 'Meeting level', monthlyBillRate: 'Monthly bill rate', feePerHire: 'Fee per hire', actualRateOrFee: 'Actual rate or fee', expectedMarginPercent: 'Expected margin', actualMarginPercent: 'Actual margin', id: 'Position ID', recordId: 'Record ID', workLocation: 'Work location', keySkills: 'Key skills', durationMonths: 'Duration' }[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()));
function readable(value: unknown): string {
  if (value == null || value === '') return '?';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') {
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value)) return '?';
    return value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase());
  }
  return String(value);
}
function formatValue(value?: string, action = '') {
  if (!value || value === '""') return '?';
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed === 'string') return readable(parsed);
    if (typeof parsed === 'number' || typeof parsed === 'boolean') return readable(parsed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>).filter(([key, item]) => key.toLowerCase() !== 'id' && key.toLowerCase() !== 'recordid' && !(typeof item === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(item)));
      return entries.length ? entries.map(([key, item]) => `${labelFor(key)}: ${readable(item)}`).join('\n') : '?';
    }
  } catch { /* Plain text audit value. */ }
  if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value)) return '?';
  if (action.toLowerCase().includes('rating') && !value.includes(':')) return `Rating: ${readable(value)}`;
  return readable(value);
}
function formatTimestamp(value: string) { return formatDateTime(value); }

export default function AuditPage() {
  const { auditEntries, canAdmin, setAuditEntries, contacts, accounts, activities, requirements } = useApp();
  const [loading, setLoading] = useState(apiEnabled && canAdmin);
  useEffect(() => { if (apiEnabled && canAdmin) { setLoading(true); void apiRequest<Array<Record<string, unknown>>>('/api/audit').then(entries => setAuditEntries(entries.map(entry => ({ id: String(entry.id), user: String(entry.user), action: String(entry.action), entityType: String(entry.entityType), recordId: String(entry.record ?? ''), previousValue: typeof entry.oldValue === 'string' ? entry.oldValue : JSON.stringify(entry.oldValue ?? ''), newValue: typeof entry.newValue === 'string' ? entry.newValue : JSON.stringify(entry.newValue ?? ''), timestamp: String(entry.createdAt) })))).catch(() => undefined).finally(() => setLoading(false)); } }, [canAdmin]);
  const recordName = (entry: typeof auditEntries[number]) => {
    const match = contacts.find(row => row.id === entry.recordId || row.stakeholderId === entry.recordId)
      || accounts.find(row => row.id === entry.recordId)
      || activities.find(row => row.id === entry.recordId)
      || requirements.find(row => row.id === entry.recordId || row.reqCode === entry.recordId);
    return (match ? ('fullName' in match ? match.fullName : 'name' in match ? match.name : 'summary' in match ? match.summary : match.roleTitle) : undefined) || `${entry.entityType} record`;
  };
  const rows = useMemo(() => auditEntries.map(entry => ({...entry, id:entry.id, recordName:recordName(entry), before:formatValue(entry.previousValue,entry.action), after:formatValue(entry.newValue,entry.action)})).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [auditEntries, contacts, accounts, activities, requirements]);
  const columns: GridColumn<typeof rows[number]>[] = [
    {id:'user',label:'User',render:row=>row.user,sortValue:row=>row.user,searchable:row=>row.user,filter:{group:'User',value:row=>row.user}},
    {id:'action',label:'Action',render:row=>row.action,sortValue:row=>row.action,searchable:row=>`${row.action} ${row.entityType}`,filter:{group:'Action',value:row=>row.action}},
    {id:'record',label:'Record',render:row=>row.recordName,sortValue:row=>row.recordName,searchable:row=>row.recordName},
    {id:'before',label:'Before',render:row=>row.before,searchable:row=>row.before,className:'data-grid-wrap'},
    {id:'after',label:'After',render:row=>row.after,searchable:row=>row.after,className:'data-grid-wrap'},
    {id:'timestamp',label:'Date and time (IST)',render:row=>formatTimestamp(row.timestamp),sortValue:row=>row.timestamp},
  ];
  if (!canAdmin) return <section className="card p-6"><h1 className="text-xl font-semibold">Administrator access required</h1><p className="mt-2 text-muted">The audit history is only available to the Administrator role.</p></section>;
  return <div><PageTitle title="Audit history" sub={apiEnabled ? 'Server recorded activity is read-only and administrator-only.' : 'View the sample changes recorded in this browser demo.'} /><DataGrid tableId="audit-history" rows={rows} columns={columns} loading={loading} statusLabel="Filter" statusGroups={['User','Action']} emptyText="No audit entries have been recorded yet." />{!loading&&rows.length===0&&null}</div>;
}
