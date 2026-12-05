import { Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';

/** A consistent shortcut to the solution workflow from client-facing workspace pages. */
export default function TechSolutionsTabLink({ className = '' }: { className?: string }) {
  return <Link to="/clients?view=solutions" className={`btn-ghost inline-flex items-center gap-2 ${className}`}>
    <Sparkles size={15} aria-hidden="true" />
    Tech solutions
  </Link>;
}
