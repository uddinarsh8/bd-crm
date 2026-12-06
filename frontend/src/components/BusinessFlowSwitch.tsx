import type { BusinessFlow } from '../utils/businessFlow';

export default function BusinessFlowSwitch({
  value,
  onChange,
  labels = { recruitment: 'Recruitment', solutions: 'Tech solutions' },
  ariaLabel = 'Business workstream',
  className = '',
}: {
  value: BusinessFlow;
  onChange: (value: BusinessFlow) => void;
  labels?: { recruitment: string; solutions: string };
  ariaLabel?: string;
  className?: string;
}) {
  return <div className={`business-flow-switch ${className}`} role="group" aria-label={ariaLabel}>
    <span className={`business-flow-indicator ${value === 'solutions' ? 'is-solutions' : ''}`} aria-hidden="true" />
    <button type="button" aria-pressed={value === 'recruitment'} onClick={() => { sessionStorage.setItem('bdcrm-business-flow', 'recruitment'); onChange('recruitment'); }} className={value === 'recruitment' ? 'is-selected' : ''}>{labels.recruitment}</button>
    <button type="button" aria-pressed={value === 'solutions'} onClick={() => { sessionStorage.setItem('bdcrm-business-flow', 'solutions'); onChange('solutions'); }} className={value === 'solutions' ? 'is-selected' : ''}>{labels.solutions}</button>
  </div>;
}
