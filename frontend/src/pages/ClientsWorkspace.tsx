import { useSearchParams } from 'react-router-dom';
import { Building2, UsersRound, ClipboardList, GitBranch, BriefcaseBusiness, Upload, Send, Sparkles } from 'lucide-react';
import AccountsPage from './AccountsPage';
import Contacts from './Contacts';
import RequirementsPage from './RequirementsPage';
import { Pipeline } from './SimplePages';
import GrowthWorkspace from './GrowthWorkspace';
import ImportPage from './ImportPage';
import ContentTransition from '../components/ContentTransition';
import SlidingTabs from '../components/SlidingTabs';
import type { BusinessFlow } from '../utils/businessFlow';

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
  const selected = rawView === 'candidates' || rawView === 'solutions' ? 'accounts' : rawView || 'accounts';
  const embeddedGrowthTab = selected === 'deals' || selected === 'outreach' || selected === 'ai-delivery' ? selected : rawView;
  const views = flow === 'solutions' ? [...sharedViews,
    { key: 'deals', label: 'Deals', icon: BriefcaseBusiness },
    { key: 'outreach', label: 'Outreach', icon: Send },
    { key: 'ai-delivery', label: 'AI delivery', icon: Sparkles },
  ] : sharedViews;

  return <div className="space-y-4">
    <section className="card space-y-4 p-4">
      <div><p className="import-eyebrow">CLIENT WORKSPACE</p><h1 className="text-xl font-bold">Clients, stakeholders &amp; requirements</h1><p className="mt-1 text-sm text-muted">One client directory with separate recruitment and technology solution work.</p></div>
      <SlidingTabs items={views.map(({ key, label, icon }) => ({ key, label, icon }))} value={selected} onChange={key => setParams({ flow, view: key })} ariaLabel={`${flow === 'solutions' ? 'Tech solutions' : 'Recruitment'} sections`} />
    </section>
    {flow === 'solutions' && <section className="card border-l-4 border-l-pink-500 bg-gradient-to-r from-pink-50/70 to-white p-4"><p className="text-sm text-slate-700"><b>Tech solutions:</b> the same accounts and stakeholders, with solution requirements and deals tracked separately from recruitment.</p></section>}
    <ContentTransition transitionKey={`${flow}:${selected}`}>
      {selected === 'accounts' ? <AccountsPage flow={flow}/> : selected === 'stakeholders' ? <Contacts flow={flow}/> : selected === 'requirements' ? <RequirementsPage flow={flow}/> : selected === 'pipeline' ? <Pipeline/> : selected === 'import' ? <ImportPage flow={flow}/> : <GrowthWorkspace embeddedTab={({deals:'Deals',outreach:'Outreach','ai-delivery':'AI delivery',marketing:'Marketing','weekly-plan':'Weekly plan'} as const)[embeddedGrowthTab as 'deals'|'outreach'|'ai-delivery'|'marketing'|'weekly-plan'] ?? 'Deals'} embeddedTitle="Tech solutions" />}
    </ContentTransition>
  </div>;
}
