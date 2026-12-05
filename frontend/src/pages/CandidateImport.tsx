import { useState } from 'react';
import { Check, Download, FileSpreadsheet, ShieldCheck, Upload } from 'lucide-react';
import Papa from 'papaparse';
import { apiEnabled, apiRequest } from '../utils/api';
import { useApp } from '../store/AppContext';

const storeKey = 'bdcrm-candidate-applications-v1';
const columns = ['Full Name', 'Email', 'Phone', 'Designation', 'Skills', 'Experience Years', 'Location', 'Source'];
type CandidateRow = { 'Full Name': string; Email: string; Phone: string; Designation: string; Skills: string; 'Experience Years': string; Location: string; Source: string; row: number; state: 'Ready' | 'Imported' | 'Rejected'; issue?: string };
type Candidate = { id: string; fullName: string; email?: string; phone?: string; designation?: string; skills: string[]; experienceYears?: number; location?: string; source?: string };
type Cycle = { id: string; requirementId: string; candidate: Candidate; cycle: number; stage: string; status: string; selectionLocked: boolean; history: Array<{ stage: string; status: string; changedAt: string }> };

export default function CandidateImport({ requirementId }: { requirementId: string }) {
  const { canEdit, notify } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function review() {
    if (!file) return;
    setBusy(true); setError('');
    try {
      let records: Record<string, string>[];
      if (file.name.toLowerCase().endsWith('.csv')) {
        records = await new Promise((resolve, reject) => Papa.parse<Record<string, string>>(file, {
          header: true,
          skipEmptyLines: true,
          complete: result => {
            const normalized = result.data.map(record => Object.fromEntries(Object.entries(record).map(([key, value]) => [key.trim(), value] as [string, string])) as Record<string, string>);
            resolve(normalized);
          },
          error: reject,
        }));
      } else {
        const { default: ExcelJS } = await import('exceljs');
        const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await file.arrayBuffer());
        const sheet = workbook.worksheets[0]; if (!sheet) throw new Error('No worksheet was found in the file.');
        const headers: string[] = []; sheet.getRow(1).eachCell((cell, column) => { headers[column - 1] = String(cell.value || '').trim(); });
        records = [];
        sheet.eachRow((row, rowNumber) => { if (rowNumber === 1) return; const record: Record<string, string> = {}; headers.forEach((header, index) => { if (header) record[header] = String(row.getCell(index + 1).text || '').trim(); }); records.push(record); });
      }
      if (records.length > 1000) throw new Error('Import up to 1,000 candidates at a time.');
      const seenEmails = new Set<string>();
      setRows(records.map((record, index) => {
        const row = Object.fromEntries(columns.map(column => [column, String(record[column] ?? '').trim()])) as Omit<CandidateRow, 'row' | 'state' | 'issue'>;
        const problems: string[] = [];
        if (!row['Full Name']) problems.push('Full Name is required');
        if (row.Email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.Email)) problems.push('Email is invalid');
        if (row.Email && seenEmails.has(row.Email.toLowerCase())) problems.push('Duplicate email in this file');
        if (row.Email) seenEmails.add(row.Email.toLowerCase());
        if (row['Experience Years'] && (!Number.isFinite(Number(row['Experience Years'])) || Number(row['Experience Years']) < 0)) problems.push('Experience Years must be a non-negative number');
        return { ...row, row: index + 2, state: problems.length ? 'Rejected' : 'Ready', issue: problems.join('; ') };
      }));
      if (!records.length) setError('The file has no candidate rows.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The candidate file could not be read.'); }
    finally { setBusy(false); }
  }

  async function confirmImport() {
    const readyRows = rows.filter(row => row.state === 'Ready');
    if (!readyRows.length) return;
    setBusy(true); setError('');
    const nextRows = [...rows];
    try {
      if (apiEnabled) {
        for (const row of readyRows) {
          try {
            await apiRequest(`/api/requirements/${requirementId}/candidates`, { method: 'POST', body: JSON.stringify({ fullName: row['Full Name'], email: row.Email || null, phone: row.Phone || null, designation: row.Designation || null, skills: row.Skills.split(',').map(skill => skill.trim()).filter(Boolean), experienceYears: row['Experience Years'] ? Number(row['Experience Years']) : null, location: row.Location || null, source: row.Source || null, stage: 'Added', status: 'In Process' }) });
            nextRows.find(item => item.row === row.row)!.state = 'Imported';
          } catch (cause) { const target = nextRows.find(item => item.row === row.row)!; target.state = 'Rejected'; target.issue = cause instanceof Error ? cause.message : 'Could not save this candidate'; }
        }
      } else {
        const cycles = (() => { try { return JSON.parse(localStorage.getItem(storeKey) || '[]') as Cycle[]; } catch { return []; } })();
        for (const row of readyRows) {
          const target = nextRows.find(item => item.row === row.row)!;
          const email = row.Email.toLowerCase();
          const sameEmail = email ? cycles.find(item => item.candidate.email?.toLowerCase() === email)?.candidate : undefined;
          const candidate = sameEmail || { id: `candidate-${Date.now()}-${row.row}`, fullName: row['Full Name'], email: row.Email || undefined, phone: row.Phone || undefined, designation: row.Designation || undefined, skills: row.Skills.split(',').map(skill => skill.trim()).filter(Boolean), experienceYears: row['Experience Years'] ? Number(row['Experience Years']) : undefined, location: row.Location || undefined, source: row.Source || undefined };
          const old = cycles.filter(item => item.requirementId === requirementId && item.candidate.id === candidate.id).sort((a, b) => b.cycle - a.cycle)[0];
          if (old && (old.selectionLocked || !['Rejected', 'Withdrawn'].includes(old.status))) { target.state = 'Rejected'; target.issue = 'Candidate already has an active cycle for this requirement'; continue; }
          const cycle = (old?.cycle || 0) + 1; const now = new Date().toISOString();
          cycles.unshift({ id: `cycle-${Date.now()}-${row.row}`, requirementId, candidate, cycle, stage: 'Added', status: 'In Process', selectionLocked: false, history: [{ stage: 'Added', status: 'In Process', changedAt: now }] });
          target.state = 'Imported';
        }
        localStorage.setItem(storeKey, JSON.stringify(cycles));
      }
      setRows(nextRows);
      const imported = nextRows.filter(row => row.state === 'Imported').length;
      const rejected = nextRows.filter(row => row.state === 'Rejected').length;
      notify(`${imported} candidate${imported === 1 ? '' : 's'} imported${rejected ? ` · ${rejected} row${rejected === 1 ? '' : 's'} need attention` : ''}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The candidate import could not be completed.'); }
    finally { setBusy(false); }
  }

  async function downloadTemplate() {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Candidates');
    sheet.addRow(columns); sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1B3D' } };
    columns.forEach((column, index) => { sheet.getColumn(index + 1).width = Math.max(column.length + 6, 18); });
    const buffer = await workbook.xlsx.writeBuffer(); const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const link = document.createElement('a'); link.href = url; link.download = 'BD-CRM-Candidate-Import-Template.xlsx'; link.click(); URL.revokeObjectURL(url);
  }

  const ready = rows.filter(row => row.state === 'Ready').length;
  return <div className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]">
    <section className="card space-y-4 p-5">
      <div><div className="import-eyebrow">CANDIDATE DATA IMPORT</div><h3 className="text-lg font-bold">Upload candidate spreadsheet</h3><p className="mt-1 text-sm text-slate-500">Review the rows first. Valid candidates are added to the selected staffing requirement; existing candidate profiles can be reused by email.</p></div>
      <label className="flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center transition hover:border-pink-300 hover:bg-pink-50/40"><Upload className="text-pink-600"/><b>{file?.name || 'Choose an Excel or CSV file'}</b><span className="text-sm text-slate-500">.xlsx or .csv · up to 1,000 candidates</span><input className="sr-only" type="file" accept=".xlsx,.csv" onChange={event => { setFile(event.target.files?.[0] || null); setRows([]); setError(''); }}/></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {file && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void review()}>{busy ? 'Working…' : 'Review spreadsheet'}</button>}
      {rows.length > 0 && <><div className="flex flex-wrap gap-3 text-sm"><span><b>{ready}</b> ready</span><span><b>{rows.filter(row => row.state === 'Imported').length}</b> imported</span><span className="text-rose-700"><b>{rows.filter(row => row.state === 'Rejected').length}</b> need attention</span></div><div className="max-h-96 overflow-auto rounded-xl border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-2">Row</th><th className="p-2">Candidate</th><th className="p-2">Skills</th><th className="p-2">Result</th></tr></thead><tbody>{rows.map(row => <tr key={row.row} className="border-t"><td className="p-2">{row.row}</td><td className="p-2"><b>{row['Full Name'] || '—'}</b><small className="block text-slate-500">{row.Email}</small></td><td className="p-2">{row.Skills || '—'}</td><td className="p-2"><span className={row.state === 'Rejected' ? 'text-rose-700' : row.state === 'Imported' ? 'text-emerald-700' : 'text-slate-600'}>{row.state}</span>{row.issue && <small className="block max-w-64 text-rose-600">{row.issue}</small>}</td></tr>)}</tbody></table></div><button type="button" className="btn btn-primary" disabled={!canEdit || busy || ready === 0} onClick={() => void confirmImport()}>{busy ? 'Importing…' : `Import ${ready} valid candidate${ready === 1 ? '' : 's'}`}</button></>}
    </section>
    <aside className="space-y-4"><section className="card p-5"><div className="grid h-11 w-11 place-items-center rounded-xl bg-pink-50 text-pink-600"><FileSpreadsheet size={20}/></div><div className="import-eyebrow mt-3">USE THE MATCHING TEMPLATE</div><h3 className="font-bold">Candidate sheet columns</h3><p className="mt-1 text-sm text-slate-500">Full Name, Email, Phone, Designation, Skills, Experience Years, Location, Source.</p><button className="btn btn-secondary mt-4 inline-flex items-center gap-2" type="button" onClick={() => void downloadTemplate()}><Download size={15}/> Download Excel template</button></section><section className="card flex gap-3 p-4"><ShieldCheck className="shrink-0 text-emerald-600" size={19}/><p className="text-sm text-slate-600">The file is checked before saving. Incomplete rows and duplicate emails within the same file are flagged, and candidate records are retained when a selection cycle ends.</p></section></aside>
  </div>;
}
