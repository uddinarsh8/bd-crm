import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Columns3, Filter, MoreHorizontal, Plus, Search, X } from 'lucide-react';

export type GridColumn<T> = { id: string; label: string; render: (row: T) => ReactNode; sortValue?: (row: T) => string | number; searchable?: (row: T) => string; filter?: { group: string; value: (row: T) => string }; className?: string; hidden?: boolean };
type Sort = { id: string; direction: 'asc' | 'desc' } | null;
// Pagination currently slices the already-loaded result set. Server-side pagination
// is a follow-up once the API exposes stable page cursors and total counts.

export default function DataGrid<T extends { id: string }>({ tableId, rows, columns, addLabel, onAdd, loading = false, rowActions, statusButton = true, statusGroups, statusLabel = 'Status', showColumns = true, showToolbar = true, emptyText = 'No rows match this filter.', pageSize: initialPageSize = 10, identityColumn, searchValue, onSearchValueChange, filterValues, onFilterValuesChange }: {
  tableId: string; rows: T[]; columns: GridColumn<T>[]; addLabel?: string; onAdd?: () => void; loading?: boolean; rowActions?: (row: T) => ReactNode; statusButton?: boolean; statusGroups?: string[]; statusLabel?: string; showColumns?: boolean; showToolbar?: boolean; emptyText?: string; pageSize?: number; identityColumn?: string; searchValue?: string; onSearchValueChange?: (value: string) => void; filterValues?: Record<string, string[]>; onFilterValuesChange?: (value: Record<string, string[]>) => void;
}) {
  const storeKey = `bdcrm-grid-columns:${sessionStorage.getItem('bdcrm-api-user-id') || sessionStorage.getItem('bdcrm-demo-name') || 'user'}:${tableId}`;
  const columnSignature = columns.map(column => `${column.id}:${Boolean(column.hidden)}`).join('|');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [open, setOpen] = useState<'filters' | 'columns' | null>(null);
  const [sort, setSort] = useState<Sort>(null);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [page, setPage] = useState(0);
  const [visible, setVisible] = useState<string[]>(() => {
    const defaults = columns.filter(column => !column.hidden).map(column => column.id);
    try { const saved = JSON.parse(localStorage.getItem(storeKey) || 'null') as string[] | null; const valid = saved?.filter(id => columns.some(column => column.id === id)) || []; return valid.length ? valid : defaults; }
    catch { return columns.filter(column => !column.hidden).map(column => column.id); }
  });
  useEffect(() => { try { localStorage.setItem(storeKey, JSON.stringify(visible)); } catch { /* Local column preferences are optional. */ } }, [storeKey, visible]);
  const previousColumnSignature = useRef(columnSignature);
  useEffect(() => {
    if (previousColumnSignature.current === columnSignature) return;
    const previousIds = new Set(previousColumnSignature.current.split('|').map(item => item.split(':')[0]));
    previousColumnSignature.current = columnSignature;
    const available = columns.map(column => column.id);
    const newlyAddedDefaults = columns.filter(column => !column.hidden && !previousIds.has(column.id)).map(column => column.id);
    setVisible(current => {
      const retained = current.filter(id => available.includes(id));
      const next = [...retained, ...newlyAddedDefaults.filter(id => !retained.includes(id))];
      return next.length ? next : columns.filter(column => !column.hidden).map(column => column.id);
    });
  }, [columnSignature]);
  const activeSearch = searchValue ?? search;
  const activeFilters = filterValues ?? filters;
  useEffect(() => { setPage(0); }, [activeSearch, JSON.stringify(activeFilters), pageSize]);
  const shownColumns = columns.filter(column => visible.includes(column.id));
  const filterGroups = useMemo(() => {
    const groups = new Map<string, Map<string, number>>();
    columns.filter(column => column.filter).forEach(column => {
      const group = column.filter!.group;
      if (statusGroups?.length && !statusGroups.includes(group)) return;
      const values = groups.get(group) || new Map<string, number>();
      rows.forEach(row => { const value = column.filter!.value(row); if (value) values.set(value, (values.get(value) || 0) + 1); });
      if (values.size) groups.set(group, values);
    });
    return [...groups.entries()];
  }, [columns, rows, statusGroups]);
  const activeCount = Object.values(activeFilters).reduce((sum, values) => sum + values.length, 0);
  const filtered = rows.filter(row => {
    const text = activeSearch.trim().toLowerCase();
    if (text && !columns.map(column => column.searchable?.(row) || '').join(' ').toLowerCase().includes(text)) return false;
    return Object.entries(activeFilters).every(([group, values]) => !values.length || columns.some(column => column.filter?.group === group && values.includes(column.filter.value(row))));
  });
  const sorted = [...filtered];
  if (sort) { const column = columns.find(item => item.id === sort.id); if (column?.sortValue) sorted.sort((a, b) => { const left = column.sortValue!(a); const right = column.sortValue!(b); const compare = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' }); return sort.direction === 'asc' ? compare : -compare; }); }
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const start = sorted.length ? safePage * pageSize + 1 : 0;
  const end = Math.min((safePage + 1) * pageSize, sorted.length);
  function updateSearch(value: string) { setSearch(value); onSearchValueChange?.(value); }
  function updateFilters(value: Record<string,string[]>) { setFilters(value); onFilterValuesChange?.(value); }
  function clearFilters() { updateFilters({}); updateSearch(''); setPage(0); }
  function cycleSort(column: GridColumn<T>) { if (!column.sortValue) return; setSort(current => current?.id !== column.id ? { id: column.id, direction: 'asc' } : current.direction === 'asc' ? { id: column.id, direction: 'desc' } : null); }
  function toggleFilter(group: string, value: string) { const selectedValues = activeFilters[group] || []; updateFilters({ ...activeFilters, [group]: selectedValues.includes(value) ? selectedValues.filter(item => item !== value) : [...selectedValues, value] }); }

  return <section className="data-grid-card">
    {showToolbar&&<div className="data-grid-toolbar"><label className="data-grid-search"><Search size={16}/><input aria-label={`Search ${tableId}`} placeholder="Search..." value={activeSearch} onChange={event => updateSearch(event.target.value)}/>{activeSearch&&<button type="button" aria-label="Clear search" onClick={()=>updateSearch('')}><X size={14}/></button>}</label>
      {statusButton && filterGroups.length > 0 && <div className="data-grid-menu-wrap"><button type="button" className="data-grid-control" aria-expanded={open==='filters'} onClick={()=>setOpen(open==='filters'?null:'filters')}><Filter size={14}/>{statusLabel}{activeCount>0&&<span className="data-grid-count">{activeCount}</span>}<ChevronDown size={13}/></button>{open==='filters'&&<div className="data-grid-popover"><b>Filters</b>{filterGroups.map(([group,values])=><div key={group}><small>{group}</small>{[...values].map(([value,count])=><button type="button" className="data-grid-filter-row" key={value} aria-pressed={(activeFilters[group]||[]).includes(value)} onClick={()=>toggleFilter(group,value)}><span className="data-grid-filter-mark">{(activeFilters[group]||[]).includes(value)&&<Check size={12}/>}</span><span>{value}</span><i>{count}</i></button>)}</div>)}</div>}</div>}
      {activeCount>0&&<button type="button" className="data-grid-clear" onClick={clearFilters}>Clear filters</button>}
      <div className="data-grid-toolbar-spacer"/>
      {showColumns&&<div className="data-grid-menu-wrap"><button type="button" className="data-grid-control" aria-expanded={open==='columns'} onClick={()=>setOpen(open==='columns'?null:'columns')}><Columns3 size={15}/>Columns<ChevronDown size={13}/></button>{open==='columns'&&<div className="data-grid-popover data-grid-columns-popover"><b>Toggle Columns</b>{columns.map(column=><button type="button" className="data-grid-column-option" key={column.id} disabled={visible.includes(column.id)&&visible.length===1} onClick={()=>setVisible(current=>current.includes(column.id)?current.filter(id=>id!==column.id):[...current,column.id])}><span>{column.label}</span>{visible.includes(column.id)&&<Check size={15}/>}</button>)}</div>}</div>}
      {addLabel&&<button type="button" className="data-grid-add" onClick={onAdd}><Plus size={16}/>{addLabel}</button>}
    </div>}
    <div className="data-grid-scroll"><table className="data-grid-table"><thead><tr>{shownColumns.map(column=><th className={column.className||''} key={column.id}><button type="button" disabled={!column.sortValue} onClick={()=>cycleSort(column)}>{column.label}{column.sortValue&&(sort?.id===column.id?(sort.direction==='asc'?<ChevronUp size={13}/>:<ChevronDown size={13}/>):<span className="data-grid-sort-pair"><ChevronUp size={10}/><ChevronDown size={10}/></span>)}</button></th>)}{rowActions&&<th className="data-grid-row-actions"><span className="sr-only">Actions</span></th>}</tr></thead><tbody>{loading?Array.from({length:Math.min(pageSize,5)},(_,index)=><tr className="data-grid-skeleton-row" key={index}><td colSpan={shownColumns.length+(rowActions?1:0)}><span className="skeleton-shimmer"/></td></tr>):pageRows.length?pageRows.map(row=><tr key={row.id}>{shownColumns.map(column=><td className={`${column.className||''} ${column.id===identityColumn?'data-grid-identity':''}`} key={column.id}>{column.render(row)}</td>)}{rowActions&&<td className="data-grid-row-actions"><div className="data-grid-row-menu"><button type="button" aria-label="Row actions" onClick={event=>{const menu=event.currentTarget.nextElementSibling;menu?.classList.toggle('is-open')}}><MoreHorizontal size={17}/></button><div>{rowActions(row)}</div></div></td>}</tr>):<tr><td colSpan={shownColumns.length+(rowActions?1:0)}><div className="data-grid-empty">{activeSearch||activeCount?<>No rows match this filter.<button type="button" onClick={clearFilters}>Clear filters</button></>:emptyText}</div></td></tr>}</tbody></table></div>
    <footer className="data-grid-footer"><label>Rows per page<select value={pageSize} onChange={event=>setPageSize(Number(event.target.value))}>{[5,10,25,50].map(size=><option key={size}>{size}</option>)}</select></label><div className="data-grid-paging"><span>{start} - {end} of {sorted.length}</span>{pageCount>1&&<><button type="button" aria-label="Previous page" disabled={safePage===0} onClick={()=>setPage(safePage-1)}><ChevronLeft size={15}/></button>{Array.from({length:pageCount},(_,index)=><button type="button" className={index===safePage?'is-current':''} key={index} onClick={()=>setPage(index)}>{index+1}</button>)}<button type="button" aria-label="Next page" disabled={safePage>=pageCount-1} onClick={()=>setPage(safePage+1)}><ChevronRight size={15}/></button></>}</div></footer>
  </section>;
}
