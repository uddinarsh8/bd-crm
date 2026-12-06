import type { BusinessFlow } from '../utils/businessFlow';
import type { KeyboardEvent } from 'react';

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
  const handleArrowNavigation = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button') || []);
    const current = buttons.indexOf(event.currentTarget);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length;
    buttons[next]?.focus();
    buttons[next]?.click();
  };

  return <div className={`business-flow-switch ${className}`} role="group" aria-label={ariaLabel}>
    <span className={`business-flow-indicator ${value === 'solutions' ? 'is-solutions' : ''}`} aria-hidden="true" />
    <button type="button" tabIndex={value === 'recruitment' ? 0 : -1} aria-pressed={value === 'recruitment'} onKeyDown={handleArrowNavigation} onClick={() => { sessionStorage.setItem('bdcrm-business-flow', 'recruitment'); onChange('recruitment'); }} className={value === 'recruitment' ? 'is-selected' : ''}>{labels.recruitment}</button>
    <button type="button" tabIndex={value === 'solutions' ? 0 : -1} aria-pressed={value === 'solutions'} onKeyDown={handleArrowNavigation} onClick={() => { sessionStorage.setItem('bdcrm-business-flow', 'solutions'); onChange('solutions'); }} className={value === 'solutions' ? 'is-selected' : ''}>{labels.solutions}</button>
  </div>;
}
