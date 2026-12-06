import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Reusable outgoing/incoming fade for route and in-page workspace switches. */
export default function ContentTransition({ transitionKey, children, className = '' }: { transitionKey: string; children: ReactNode; className?: string }) {
  const latestChildren = useRef(children);
  const lastStableChildren = useRef(children);
  const currentKey = useRef(transitionKey);
  const [displayedChildren, setDisplayedChildren] = useState(children);
  const [phase, setPhase] = useState<'idle' | 'leaving' | 'entering'>('idle');
  latestChildren.current = children;
  if (phase === 'idle' && currentKey.current === transitionKey) lastStableChildren.current = children;

  useLayoutEffect(() => {
    if (currentKey.current === transitionKey) return;
    currentKey.current = transitionKey;
    setDisplayedChildren(lastStableChildren.current);
    setPhase('leaving');
    let enterTimer = 0;
    const leaveTimer = window.setTimeout(() => {
      const nextChildren = latestChildren.current;
      setDisplayedChildren(nextChildren);
      lastStableChildren.current = nextChildren;
      setPhase('entering');
      enterTimer = window.setTimeout(() => setPhase('idle'), 500);
    }, 260);
    return () => { window.clearTimeout(leaveTimer); window.clearTimeout(enterTimer); };
  }, [transitionKey]);

  const content = phase === 'idle' ? children : displayedChildren;
  return <div className={`content-transition-stage ${phase === 'leaving' ? 'is-leaving' : ''} ${phase === 'entering' ? 'is-entering' : ''} ${className}`}>{content}</div>;
}
