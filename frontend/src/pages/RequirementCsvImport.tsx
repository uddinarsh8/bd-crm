import { useState } from 'react';
import Papa from 'papaparse';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { EngagementType, PositionRecord, Requirement } from '../types';
import { apiEnabled, apiRequest } from '../utils/api';
import type { BusinessFlow } from '../utils/businessFlow';

const columns = ['Account', 'Stakeholder Email', 'Stakeholder Name', 'Work Type', 'Role Title', 'Key Skills', 'Positions', 'Experience Range', 'Location', 'Engagement Type', 'Monthly Bill Rate (INR)', 'Contract Duration (Months)', 'Fee Per Hire (INR)', 'Project Value (INR)', 'Expected Margin %', 'Business Needs', 'Commercial Expectations', 'Technical Stack', 'Technical Specifications', 'Technical Deliverables', 'Summary', 'BD Owner'];

type WorkType = 'Staffing' | 'Business' | 'Technical';
interface ImportRow {
  row: number;
  source: Record<string, string>;
  account: string;
  stakeholder: string;
  workType: WorkType;
  roleTitle: string;
  owner: string;
  contactId?: string;
  valid: boolean;
  imported?: boolean;
  error: string;
}

const value = (row: Record<string, string>, key: string) => (row[key] || '').trim();
const numberValue = (row: Record<string, string>, key: string) => value(row, key) ? Number(value(row, key)) : 0;
const parseWorkType = (raw: string, flow: BusinessFlow): WorkType => {
  const normalized = raw.trim().toLowerCase();
  if (['business', 'business need', 'technology solution - business need', 'tech solution business'].includes(normalized)) return 'Business';
  if (['technical', 'technical scope', 'technology solution - technical scope', 'tech solution technical'].includes(normalized)) return 'Technical';
  if (['staffing', 'recruitment', 'staffing & recruitment'].includes(normalized)) return 'Staffing';
  return flow === 'solutions' ? 'Technical' : 'Staffing';
};

export default function RequirementCsvImport({ flow }: { flow: BusinessFlow }) {
  const { contacts, requirements, setRequirements, users, role, userName, addAudit, refreshFromApi, notify } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<number | null>(null);

  function downloadTemplate() {
    const blob = new Blob([`${columns.join(',')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = 'bd-crm-requirements-template.csv'; link.click(); URL.revokeObjectURL(url);
  }

  async function reviewFile() {
    if (!file) return;
    setBusy(true); setError(''); setResult(null);
    try {
      const parsed = await new Promise<Record<string, string>[]>((resolve, reject) => Papa.parse<Record<string, string>>(file, {
        header: true, skipEmptyLines: true,
        complete: response => response.errors.length ? reject(new Error(response.errors[0].message)) : resolve(response.data),
        error: reject,
      }));
      const allowedOwners = new Set([userName, ...users.filter(item => item.isActive && (item.role === 'User' || item.role === 'BD Lead')).map(item => item.name)]);
      setRows(parsed.map((source, index) => {
        const account = value(source, 'Account');
        const email = value(source, 'Stakeholder Email').toLowerCase();
        const name = value(source, 'Stakeholder Name');
        const matches = contacts.filter(contact => contact.account.toLowerCase() === account.toLowerCase() && (email ? contact.email.toLowerCase() === email : contact.fullName.toLowerCase() === name.toLowerCase()));
        const owner = value(source, 'BD Owner') || userName;
        const workType = parseWorkType(value(source, 'Work Type'), flow);
        const engagement = (value(source, 'Engagement Type') || 'Contract') as EngagementType;
        const issues: string[] = [];
        if (!account) issues.push('Account is required');
        if (!name && !email) issues.push('Stakeholder name or email is required');
        if (!matches.length) issues.push('Stakeholder does not match an existing contact under this account');
        if (matches.length > 1) issues.push('Stakeholder is ambiguous; use a unique email');
        if (!value(source, 'Role Title')) issues.push('Role title is required');
        if (flow === 'recruitment' && workType !== 'Staffing') issues.push('Choose Staffing work type for the Recruitment import');
        if (flow === 'solutions' && workType === 'Staffing') issues.push('Choose Business or Technical work type for the Tech solutions import');
        if (!allowedOwners.has(owner)) issues.push('BD Owner must be you or an active BD Lead/User');
        if (role === 'User' && owner !== userName) issues.push('Users can assign imported requirements only to themselves');
        if (!['Contract', 'Permanent hire', 'Project/RPO'].includes(engagement)) issues.push('Engagement Type must be Contract, Permanent hire, or Project/RPO');
        const positions = numberValue(source, 'Positions') || (workType === 'Staffing' ? 0 : 1);
        if (!Number.isInteger(positions) || positions < 1) issues.push('Positions must be a whole number of at least 1');
        if (workType === 'Staffing') {
          const valueKey = engagement === 'Contract' ? 'Monthly Bill Rate (INR)' : engagement === 'Permanent hire' ? 'Fee Per Hire (INR)' : 'Project Value (INR)';
          if (!Number.isFinite(numberValue(source, valueKey)) || numberValue(source, valueKey) <= 0) issues.push(`${valueKey} must be greater than 0`);
          if (engagement === 'Contract' && (!Number.isInteger(numberValue(source, 'Contract Duration (Months)')) || numberValue(source, 'Contract Duration (Months)') < 1)) issues.push('Contract duration must be at least 1 month');
          const margin = value(source, 'Expected Margin %') ? numberValue(source, 'Expected Margin %') : 20;
          if (!Number.isFinite(margin) || margin < 0 || margin > 100) issues.push('Expected Margin must be between 0 and 100');
        }
        return { row: index + 2, source, account, stakeholder: matches[0]?.fullName || name || email, workType, roleTitle: value(source, 'Role Title'), owner, contactId: matches.length === 1 ? matches[0].id : undefined, valid: issues.length === 0, error: issues.join('; ') };
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the CSV file. Download and use the requirements template.');
    } finally { setBusy(false); }
  }

  async function importRows() {
    const validRows = rows.filter(item => item.valid && !item.imported);
    if (!validRows.length) return;
    setBusy(true); setError('');
    let imported = 0;
    try {
      for (const item of validRows) {
        const source = item.source;
        const positions = numberValue(source, 'Positions') || (item.workType === 'Staffing' ? 1 : 1);
        const engagement = (value(source, 'Engagement Type') || 'Contract') as EngagementType;
        const billRate = numberValue(source, 'Monthly Bill Rate (INR)');
        const duration = numberValue(source, 'Contract Duration (Months)');
        const fee = numberValue(source, 'Fee Per Hire (INR)');
        const project = numberValue(source, 'Project Value (INR)');
        const margin = value(source, 'Expected Margin %') ? numberValue(source, 'Expected Margin %') : 20;
        const technicalStack = value(source, 'Technical Stack').split(/[;,]/).map(item => item.trim()).filter(Boolean);
        const payload = {
          contactId: item.contactId, bdOwner: item.owner, requirementType: item.workType,
          roleTitle: item.roleTitle, skills: value(source, 'Key Skills') || null, positionsRequested: positions,
          experienceRange: value(source, 'Experience Range') || null, workLocation: value(source, 'Location') || null,
          engagementType: engagement, monthlyBillRate: item.workType === 'Staffing' && engagement === 'Contract' ? billRate : null,
          contractMonths: item.workType === 'Staffing' && engagement === 'Contract' ? duration : null,
          feePerHire: item.workType === 'Staffing' && engagement === 'Permanent hire' ? fee : null,
          projectValue: item.workType === 'Staffing' && engagement === 'Project/RPO' ? project : null,
          expectedMarginPercent: margin, businessNeeds: value(source, 'Business Needs') || null,
          commercialExpectations: value(source, 'Commercial Expectations') || null, technicalStack,
          technicalSpecifications: value(source, 'Technical Specifications') || null,
          technicalDeliverables: value(source, 'Technical Deliverables') || null, summary: value(source, 'Summary'),
        };
        if (apiEnabled) {
          await apiRequest('/api/requirements', { method: 'POST', body: JSON.stringify(payload) });
        } else {
          const contact = contacts.find(contact => contact.id === item.contactId)!;
          const positionsData: PositionRecord[] = Array.from({ length: positions }, (_, index) => ({ id: `pos-${Date.now()}-${imported}-${index}`, candidateName: '', status: 'Open', joiningDate: '', actualRateOrFee: 0, actualMarginPercent: 0 }));
          const requirement: Requirement = {
            id: `req-${Date.now()}-${imported}`, reqCode: `REQ-${new Date().getFullYear()}-${String(requirements.length + imported + 1).padStart(3, '0')}`,
            raisedBy: contact.fullName, raisedByContactId: contact.id, sourceMeeting: '', requirementType: item.workType,
            businessNeeds: payload.businessNeeds || '', commercialExpectations: payload.commercialExpectations || '', technicalStack,
            technicalSpecifications: payload.technicalSpecifications || '', technicalDeliverables: payload.technicalDeliverables || '', roleTitle: item.roleTitle,
            keySkills: payload.skills || '', positions, experienceRange: payload.experienceRange || '', workLocation: payload.workLocation || '',
            dateReceived: new Date().toISOString().slice(0, 10), status: 'New', bdOwner: item.owner, account: contact.account, engagementType: engagement,
            monthlyBillRate: payload.monthlyBillRate || 0, durationMonths: duration, feePerHire: payload.feePerHire || 0,
            projectValue: payload.projectValue || 0, expectedMarginPercent: margin, actualMarginPercent: 0, positionsData, summary: payload.summary,
          };
          setRequirements(current => [requirement, ...current]);
          addAudit({ action: 'Requirement created from CSV import', entityType: 'Requirement', recordId: requirement.reqCode, newValue: JSON.stringify({ roleTitle: requirement.roleTitle, requirementType: requirement.requirementType, bdOwner: requirement.bdOwner }) });
        }
        imported += 1;
        setRows(current => current.map(row => row.row === item.row ? { ...row, imported: true } : row));
      }
      if (apiEnabled) await refreshFromApi();
      const totalImported = rows.filter(row => row.imported).length + imported;
      setResult(totalImported); notify(`${imported} requirement${imported === 1 ? '' : 's'} imported.`);
    } catch (cause) {
      setError(`${imported} requirement${imported === 1 ? '' : 's'} imported before an error: ${cause instanceof Error ? cause.message : 'Import stopped.'} Review the CSV and retry only the remaining rows.`);
    } finally { setBusy(false); }
  }

  const validCount = rows.filter(row => row.valid && !row.imported).length;
  const importedCount = rows.filter(row => row.imported).length;
  return <section className="card space-y-4 border-pink-100 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2 font-semibold"><FileSpreadsheet size={17} className="text-pink-600"/>Import requirements from CSV</div><p className="mt-1 text-sm text-slate-500">Match each row to an existing client stakeholder. Review errors before importing.</p></div><button type="button" className="btn-ghost" onClick={downloadTemplate}><Download size={15}/>Download CSV template</button></div>
    <div className="flex flex-wrap items-center gap-3"><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm hover:border-pink-300 hover:bg-pink-50/40"><Upload size={16} className="text-pink-600"/>{file?.name || 'Choose a .csv file'}<input className="sr-only" type="file" accept=".csv,text/csv" onChange={event => { setFile(event.target.files?.[0] || null); setRows([]); setError(''); setResult(null); }}/></label><button type="button" className="btn btn-primary" disabled={!file || busy || rows.length > 0} onClick={() => void reviewFile()}>{busy ? 'Please wait…' : 'Review CSV'}</button>{rows.length > 0 && result === null && <button type="button" className="btn btn-primary" disabled={!validCount || busy} onClick={() => void importRows()}>{busy ? 'Importing…' : `Import ${validCount} valid row${validCount === 1 ? '' : 's'}`}</button>}</div>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {result !== null && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">Imported {result} requirement{result === 1 ? '' : 's'} successfully.</p>}
    {rows.length > 0 && <><p className="text-sm text-slate-600">{importedCount} imported · {validCount} ready to import · {rows.filter(row => !row.valid).length} with errors</p><div className="max-h-80 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[720px] text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">CSV row</th><th className="p-3">Client / stakeholder</th><th className="p-3">Work type</th><th className="p-3">Requirement</th><th className="p-3">Review</th></tr></thead><tbody>{rows.map(item => <tr key={item.row} className="border-t border-slate-100"><td className="p-3">{item.row}</td><td className="p-3">{item.account}<small className="block text-slate-500">{item.stakeholder}</small></td><td className="p-3">{item.workType}</td><td className="p-3">{item.roleTitle || '—'}</td><td className="p-3"><span className={item.imported ? 'font-medium text-emerald-700' : item.valid ? 'font-medium text-emerald-700' : 'font-medium text-rose-700'}>{item.imported ? 'Imported' : item.valid ? 'Ready' : item.error}</span></td></tr>)}</tbody></table></div></>}
    <p className="text-xs text-slate-500">CSV import creates requirements only. Stakeholders must already exist in the CRM. Shared-server imports use the same permission checks as the requirement form.</p>
  </section>;
}
