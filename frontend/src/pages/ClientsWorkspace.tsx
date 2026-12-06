import { useSearchParams } from 'react-router-dom';
import { Building2, UsersRound, ClipboardList, GitBranch, BriefcaseBusiness, Upload, Send, Sparkles } from 'lucide-react';
import AccountsPage from './AccountsPage';
import Contacts from './Contacts';
import RequirementsPage from './RequirementsPage';
import { Pipeline } from './SimplePages';
import GrowthWorkspace from './GrowthWorkspace';
import ImportPage from './ImportPage';
import type { BusinessFlow } from '../utils/businessFlow';
import BusinessFlowSwitch from '../components/BusinessFlowSwitch';

const sharedViews = [
  { key: 'accounts', label: 'Accounts', icon: Building2 },
  { key: 'stakeholders', label: 'Stakeholders', icon: UsersRound },
  { key: 'requirements', label: 'Requirements', icon: ClipboardList },
  { key: 'pipeline', label: 'Pipeline', icon: GitBranch },
  { key: 'import', label: 'Data Import', icon: Upload },
] as const;

export default function ClientsWorkspace() {
  const [params, setParams] = useSearchParams();
  const flow: BusinessFlow = params.get('flow') === 'solutions' || params.get('view') === 'solutions' ? 'solutions' : 'recruitment';
  const rawView = params.get('view');
  // Keep existing Outreach / AI delivery links working, but show them as sections of Deals.
  const selected = rawView === 'candidates' ? 'accounts' : rawView === 'solutions' || (flow === 'solutions' && (rawView === 'outreach' || rawView === 'ai-delivery')) ? 'deals' : rawView || 'accounts';
  const dealSection = flow === 'solutions' && (rawView === 'outreach' || rawView === 'ai-delivery') ? rawView : 'deals';
  const embeddedGrowthTab = selected === 'deals' ? dealSection : rawView;
  const views = flow === 'solutions' ? [...sharedViews,
    { key: 'deals', label: 'Deals', icon: BriefcaseBusiness },
  ] : sharedViews;
  const changeFlow = (nextFlow: BusinessFlow) => {
    const nextView = nextFlow === 'solutions'
      ? selected
      : (sharedViews.some(view => view.key === selected) ? selected : 'accounts');
    setParams({ flow: nextFlow, view: nextView });
  };
  const changeRequirementFlow = (nextFlow: BusinessFlow) => setParams({ flow: nextFlow, view: 'requirements' });

  return <div className="space-y-4">
    <section className="card space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="import-eyebrow">CLIENT WORKSPACE</p><h1 className="text-xl font-bold">Clients, stakeholders &amp; requirements</h1><p className="mt-1 text-sm text-muted">One client directory with separate recruitment and technology solution work.</p></div>
        <BusinessFlowSwitch value={flow} onChange={changeFlow} ariaLabel="Client workstream" />
      </div>
      <nav className="flex flex-wrap gap-2 border-t border-slate-100 pt-3" aria-label={`${flow === 'solutions' ? 'Tech solutions' : 'Recruitment'} sections`}>
        {views.map(({ key, label, icon: Icon }) => <button key={key} type="button" aria-pressed={selected === key} onClick={() => setParams({ flow, view: key })} className={`btn-ghost ${selected === key ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white hover:bg-[#17264d]' : ''}`}><Icon size={15}/>{label}</button>)}
      </nav>
    </section>
    {flow === 'solutions' && <section className="card border-l-4 border-l-pink-500 bg-gradient-to-r from-pink-50/70 to-white p-4"><p className="text-sm text-slate-700"><b>Tech solutions:</b> the same accounts and stakeholders, with solution requirements and deals tracked separately from recruitment.</p></section>}
    {flow === 'solutions' && selected === 'deals' && <nav className="flex flex-wrap gap-2 pl-1" aria-label="Tech solutions deal sections">
      {([{key:'deals',label:'Deals',icon:BriefcaseBusiness},{key:'outreach',label:'Outreach',icon:Send},{key:'ai-delivery',label:'AI delivery',icon:Sparkles}] as const).map(({key,label,icon:Icon})=><button key={key} type="button" aria-pressed={dealSection === key} onClick={() => setParams({flow:'solutions',view:key})} className={`btn-ghost ${dealSection === key ? 'border-[#0f1b3d] bg-[#0f1b3d] text-white hover:bg-[#17264d]' : ''}`}><Icon size={15}/>{label}</button>)}
    </nav>}
    {selected === 'accounts' ? <AccountsPage flow={flow}/> : selected === 'stakeholders' ? <Contacts flow={flow}/> : selected === 'requirements' ? <RequirementsPage flow={flow} onFlowChange={changeRequirementFlow}/> : selected === 'pipeline' ? <Pipeline/> : selected === 'import' ? <ImportPage flow={flow}/> : <GrowthWorkspace embeddedTab={({deals:'Deals',outreach:'Outreach','ai-delivery':'AI delivery',marketing:'Marketing','weekly-plan':'Weekly plan'} as const)[embeddedGrowthTab as 'deals'|'outreach'|'ai-delivery'|'marketing'|'weekly-plan'] ?? 'Deals'} embeddedTitle="Tech solutions" />}
  </div>;
}
