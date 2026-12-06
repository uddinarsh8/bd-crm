import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Contact, Requirement, Role } from '../types';
import type { ScorecardMetrics } from '../utils/scorecards';
import { formatDate } from '../utils/dateFormat';

type Props = {
  accountName: string; flow: 'recruitment' | 'solutions'; role: Role; contacts: Contact[]; requirements: Requirement[];
  requested: number; joined: number; potential: number; realised: number; expectedValue: number; annualTarget: number;
  currentYear: ScorecardMetrics; allTime: ScorecardMetrics; onSetTarget: () => void;
};
const money = (value: number) => value > 0 ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value) : 'Not recorded';
const warmthOrder = ['Hot', 'Warm', 'Slightly Warm', 'Cold', 'Parked'];
const stages = [
  { key: 'Requested', label: 'Requirement' }, { key: 'Profiles Shared', label: 'Sourced' },
  { key: 'Interviewing', label: 'Interview' }, { key: 'Offered', label: 'Offer' }, { key: 'Joined', label: 'Joined' },
];

export default function AccountPerformanceCard({ accountName, flow, role, contacts, requirements, requested, joined, potential, realised, expectedValue, annualTarget, currentYear, allTime, onSetTarget }: Props) {
  const [warmthFilter, setWarmthFilter] = useState('All');
  const [positionFilter, setPositionFilter] = useState('');
  const accountRoleContacts = useMemo(() => [...contacts].sort((a, b) => {
    const warmthDiff = warmthOrder.indexOf(a.relationshipStatus) - warmthOrder.indexOf(b.relationshipStatus);
    if (warmthDiff) return warmthDiff;
    return (a.nextFollowUp || '9999').localeCompare(b.nextFollowUp || '9999');
  }), [contacts]);
  const warmthCounts = warmthOrder.map(value => ({ value, count: contacts.filter(contact => contact.relationshipStatus === value).length }));
  const uncontactedHot = contacts.filter(contact => contact.relationshipStatus === 'Hot' && !contact.lastContact);
  const currentBottomLine = currentYear.realisedBottomLine;
  const gap = annualTarget - currentBottomLine;
  const openPositions = Math.max(0, requested - joined);
  const positionRows = requirements.flatMap(requirement => (requirement.positionsData || []).map(position => ({ ...position, requirement }))).filter(position => !positionFilter || (positionFilter === 'Requested' ? position.status === 'Open' : position.status === positionFilter));
  const stageCount = (status: string) => requirements.reduce((total, requirement) => total + (requirement.positionsData || []).filter(position => position.status === status).length, 0);
  const stageDataComplete = requirements.length > 0 && requirements.every(requirement => (requirement.positionsData || []).length >= requirement.positions);
  const stageProgress = stages.reduce((highest, stage, index) => stageCount(stage.key) > 0 ? index : highest, 0);
  const conversion = Math.max(0, Math.min(100, currentYear.requirementConversionRate));
  const fill = Math.max(0, Math.min(100, currentYear.fillRate));
  const realisedMargin = allTime.realisedRevenue ? allTime.realisedBottomLine / allTime.realisedRevenue * 100 : null;
  const potentialMargin = allTime.potentialRevenue ? allTime.potentialBottomLine / allTime.potentialRevenue * 100 : null;
  const maxChartValue = Math.max(annualTarget, currentBottomLine, 1);
  const actualChartWidth = Math.min(100, currentBottomLine / maxChartValue * 100);
  const targetPosition = Math.min(100, annualTarget / maxChartValue * 100);

  return <div className="account-performance">
    <section className="account-needs-strip" aria-label="Needs attention">
      <b>Needs you</b>
      {uncontactedHot.slice(0, 1).map(contact => <Link key={contact.id} to={`/contacts/${contact.id}`}>Follow up {contact.fullName} · Hot · no contact date recorded <span>›</span></Link>)}
      {openPositions > 0 && <Link to={`/clients?flow=${flow}&view=requirements`}>{openPositions} of {requested} positions are still open <span>›</span></Link>}
      {role !== 'User' && annualTarget > 0 && gap > 0 && <Link to={`/clients?flow=${flow}&view=requirements`}>Bottom-line shortfall: {money(gap)} <span>›</span></Link>}
      {!uncontactedHot.length && openPositions === 0 && (role === 'User' || annualTarget <= 0 || gap <= 0) && <span className="account-needs-clear">No urgent account actions identified from the available records.</span>}
    </section>

    <section className="account-highlight-grid" aria-label="Account snapshot">
      <article className="account-highlight-card"><span>Positions filled</span><b>{joined} of {requested}</b><small>{openPositions} still open · {requirements.length} {requirements.length === 1 ? 'requirement' : 'requirements'}</small></article>
      <article className="account-highlight-card"><span>Realised revenue</span><b>{money(realised)}</b><small>{role === 'User' ? 'Recorded from filled positions' : `Bottom line ${money(allTime.realisedBottomLine)}${realisedMargin !== null ? ` · ${Math.round(realisedMargin)}% margin` : ''}`}</small></article>
      <article className="account-highlight-card"><span>Potential value</span><b>{money(potential)}</b><small>{role === 'User' ? 'Based on saved requirements' : `Potential bottom line ${money(allTime.potentialBottomLine)}`}</small></article>
      <article className={`account-highlight-card ${role !== 'User' && annualTarget > currentBottomLine ? 'needs-attention' : ''}`}>
        <span>{role === 'User' ? 'Open requirements' : 'Annual target (bottom line)'}</span>
        <b>{role === 'User' ? requirements.filter(item => !item.status.startsWith('Closed')).length : annualTarget > 0 ? money(annualTarget) : 'Not set'}</b>
        <small>{role === 'User' ? 'Roles currently being worked' : annualTarget > 0 ? gap > 0 ? `${money(gap)} short · see target chart` : `${money(Math.abs(gap))} above target` : 'Add a target to track this account'}</small>
        {role !== 'User' && annualTarget <= 0 && <button type="button" onClick={onSetTarget}>Set target</button>}
      </article>
    </section>

    <section className="account-money-panel" aria-label="Revenue and bottom line explained">
      <div className="account-panel-title"><div><span className="import-eyebrow">POTENTIAL VS REALISED</span><h3>Where the account value stands</h3></div>
        {role !== 'User' && realisedMargin !== null && potentialMargin !== null && <span className="account-margin-check">Margin holds at about {Math.round(Math.min(realisedMargin, potentialMargin))}–{Math.round(Math.max(realisedMargin, potentialMargin))}%</span>}
      </div>
      <div className="account-money-grid">
        <article><span>Potential value</span><b>{money(allTime.potentialRevenue)}</b><small>What the client would pay if all requested positions were filled.</small></article>
        {role !== 'User' && <article><span>Potential bottom line</span><b>{money(allTime.potentialBottomLine)}</b><small>Estimated amount kept after costs, based on saved margin details.</small></article>}
        <article><span>Realised revenue</span><b>{money(allTime.realisedRevenue)}</b><small>Revenue recorded for positions marked as joined.</small></article>
        {role !== 'User' && <article><span>Realised bottom line</span><b>{money(allTime.realisedBottomLine)}</b><small>Amount kept so far, based on recorded joined-position margin.</small></article>}
      </div>
    </section>

    {role !== 'User' && annualTarget > 0 && <section className="account-target-panel">
      <div className="account-panel-title"><div><span className="import-eyebrow">CURRENT FINANCIAL YEAR</span><h3>Won against target</h3></div><b>{gap > 0 ? `Shortfall vs annual target (bottom line): ${money(gap)}` : `Target exceeded by ${money(Math.abs(gap))} on bottom line`}</b></div>
      <div className="account-target-track" role="img" aria-label={`Realised bottom line ${money(currentBottomLine)} versus annual target ${money(annualTarget)}`} title={`Realised bottom line: ${money(currentBottomLine)} · Target: ${money(annualTarget)}`}><span style={{ width: `${actualChartWidth}%` }}/><i style={{ left: `${targetPosition}%` }}/></div>
      <div className="account-target-legend"><span><i className="actual-dot"/>Realised bottom line: {money(currentBottomLine)}</span><span><i className="target-dash"/>Target: {money(annualTarget)}</span></div>
      <small className="account-chart-note">One current-year snapshot is available; monthly history is not available for a 6M/12M chart yet.</small>
    </section>}

    <div className="account-detail-grid">
      <section className="account-fulfilment-panel">
        <div className="account-panel-title"><div><span className="import-eyebrow">STAFFING PROGRESS</span><h3>Fulfilment</h3></div><b>{joined} / {requested} joined · {fill.toFixed(1)}%</b></div>
        <div className="account-stepper" aria-label="Fulfilment stages">{stages.map((stage, index) => { const count = stage.key === 'Requested' ? requested : stageCount(stage.key); const noData = stage.key !== 'Requested' && !stageDataComplete; const active = index === stageProgress; const done = index < stageProgress; return <button type="button" key={stage.key} className={`${active ? 'is-current' : ''} ${done ? 'is-done' : ''}`} aria-pressed={positionFilter === stage.key} onClick={() => setPositionFilter(positionFilter === stage.key ? '' : stage.key)}><i>{done ? '✓' : String(index + 1)}</i><span>{stage.label}</span><b>{noData ? '—' : count}</b></button>; })}</div>
        <div className="account-checklist"><div><b>Checklist · {fill.toFixed(0)}%</b><span>{joined} of {requested} positions joined</span></div><div className="account-checklist-track"><i style={{ width: `${fill}%` }}/></div></div>
        <p className="account-next-step"><b>Next step:</b> {openPositions ? `Source the ${openPositions} open ${openPositions === 1 ? 'position' : 'positions'}.` : 'All requested positions are joined.'}</p>
        {positionFilter && <div className="account-filtered-positions"><b>{stages.find(stage => stage.key === positionFilter)?.label} positions</b>{positionRows.length ? positionRows.map(position => <span key={`${position.requirement.id}-${position.id}`}>{position.requirement.roleTitle} · {position.requirement.account}</span>) : <small>No data yet for this stage.</small>}</div>}
        <small className="account-data-note">Intermediate stages use saved position statuses only. Unknown counts are shown as —.</small>
      </section>

      <section className="account-scorecard-panel">
        <div className="account-panel-title"><div><span className="import-eyebrow">CURRENT FINANCIAL YEAR</span><h3>Scorecard</h3></div><span>From saved requirement records</span></div>
        <div className="account-scorecard-grid">
          <article><span>Requirements generated</span><b>{currentYear.requirementsGenerated}</b></article>
          <article><span>Positions joined / requested</span><b>{currentYear.positionsJoined} / {currentYear.positionsRequested}</b></article>
          {role !== 'User' && <article><span>Potential bottom line</span><b>{money(currentYear.potentialBottomLine)}</b></article>}
          <article><span>Realised revenue</span><b>{money(currentYear.realisedRevenue)}</b></article>
          {role !== 'User' && <article><span>Realised bottom line</span><b>{money(currentYear.realisedBottomLine)}</b></article>}
          <article className="scorecard-rate"><span>Fill rate</span><b>{currentYear.fillRate.toFixed(1)}%</b><i><em style={{ width: `${fill}%` }}/></i></article>
          <article className="scorecard-rate"><span>Requirement conversion</span><b>{currentYear.requirementConversionRate.toFixed(1)}%</b><i><em style={{ width: `${conversion}%` }}/></i></article>
        </div>
      </section>
    </div>

    {expectedValue <= 0 && role !== 'User' && <div className="account-target-task"><div><b>Expected annual value · Not set</b><span>Add an annual target to track expected account value.</span></div><button type="button" onClick={onSetTarget}>Set target</button></div>}

    <section className="account-stakeholder-panel">
      <div className="account-panel-title"><div><span className="import-eyebrow">ACCOUNT CONTACTS</span><h3>Stakeholders</h3></div><span>{contacts.length} linked</span></div>
      <div className="account-warmth-filters" role="group" aria-label="Filter stakeholders by relationship warmth"><button type="button" aria-pressed={warmthFilter === 'All'} onClick={() => setWarmthFilter('All')}>All {contacts.length}</button>{warmthCounts.map(item => item.count > 0 && <button type="button" key={item.value} aria-pressed={warmthFilter === item.value} onClick={() => setWarmthFilter(warmthFilter === item.value ? 'All' : item.value)}>{item.value} {item.count}</button>)}</div>
      <div className="account-stakeholder-table-wrap"><table className="account-stakeholder-table"><thead><tr><th>Name</th><th>Warmth</th><th>Role / last contact</th><th>Next action</th></tr></thead><tbody>{accountRoleContacts.filter(contact => warmthFilter === 'All' || contact.relationshipStatus === warmthFilter).map(contact => <tr key={contact.id} className={contact.relationshipStatus === 'Parked' ? 'is-parked' : ''}><td><Link to={`/contacts/${contact.id}`}>{contact.fullName}</Link><small>{contact.email || 'Email not recorded'}</small></td><td><span className={`account-warmth-badge warmth-${contact.relationshipStatus.toLowerCase().replace(/\s+/g, '-')}`}>{contact.relationshipStatus}</span></td><td><b>{contact.designation || 'Role not recorded'}</b><small>{contact.lastContact ? `Last contact ${formatDate(contact.lastContact)}` : 'No contact date recorded'}</small></td><td>{contact.nextAction || 'No next action set'}<small>{contact.nextFollowUp ? `Due ${formatDate(contact.nextFollowUp)}` : ''}</small></td></tr>)}</tbody></table>{!contacts.length && <p className="account-stakeholder-empty">No visible stakeholders linked to this account.</p>}</div>
    </section>
  </div>;
}
