import { useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

export type SlidingTabItem = { key: string; label: string; icon?: LucideIcon };

export default function SlidingTabs({ items, value, onChange, ariaLabel }: { items: SlidingTabItem[]; value: string; onChange: (value: string) => void; ariaLabel: string }) {
  const navRef = useRef<HTMLElement>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicator, setIndicator] = useState({ x: 0, y: 0, width: 0, height: 0, ready: false });
  useLayoutEffect(() => {
    const update = () => {
      const nav = navRef.current;
      const button = buttonRefs.current[items.findIndex(item => item.key === value)];
      if (!nav || !button) return;
      const parent = nav.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      setIndicator({ x: rect.left - parent.left + nav.scrollLeft, y: rect.top - parent.top + nav.scrollTop, width: rect.width, height: rect.height, ready: true });
    };
    update();
    const observer = new ResizeObserver(update);
    if (navRef.current) observer.observe(navRef.current);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [items, value]);
  return <nav ref={navRef} className="sliding-tabs" aria-label={ariaLabel}>
    <span className={`sliding-tab-indicator ${indicator.ready ? 'is-ready' : ''}`} aria-hidden="true" style={{ width: indicator.width, height: indicator.height, transform: `translate(${indicator.x}px, ${indicator.y}px)` }}/>
    {items.map((item, index) => { const Icon = item.icon; return <button ref={node => { buttonRefs.current[index] = node; }} type="button" key={item.key} aria-pressed={value === item.key} className={value === item.key ? 'is-active' : ''} onClick={() => onChange(item.key)}>{Icon && <Icon size={15} />}{item.label}</button>; })}
  </nav>;
}
