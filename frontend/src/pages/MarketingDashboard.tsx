import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarDays, CheckCircle2, Clock3, Megaphone, PenLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import { apiEnabled, apiRequest } from '../utils/api';

type MarketingPost = {
  id: string;
  date: string;
  topic: string;
  pillar: string;
  format: string;
  status: string;
  results: Array<{ days: number; reach: number; likes: number; comments: number; shares: number; followers: number }>;
};

function demoPosts(): MarketingPost[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('bdcrm-gostack-mvp-v1') ?? 'null');
    return (parsed?.posts ?? []).map((post: Record<string, unknown>) => ({
      id: String(post.id), date: String(post.date), topic: String(post.topic), pillar: String(post.pillar), format: String(post.format), status: String(post.status),
      results: Array.isArray(post.results) ? post.results as MarketingPost['results'] : [],
    }));
  } catch { return []; }
}

export default function MarketingDashboard() {
  const { apiMode } = useApp();
  const [posts, setPosts] = useState<MarketingPost[]>(() => apiMode ? [] : demoPosts());
  const [loading, setLoading] = useState(apiMode);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!apiMode || !sessionStorage.getItem('bdcrm-api-token')) return;
    let active = true;
    void apiRequest<Array<Record<string, unknown>>>('/api/marketing/posts')
      .then(rows => {
        if (!active) return;
        setPosts(rows.map(row => ({
          id: String(row.id), date: String(row.scheduledDate), topic: String(row.topic), pillar: String(row.pillar), format: String(row.format), status: String(row.status),
          results: Array.isArray(row.results) ? row.results.map((result: any) => ({ days: Number(result.daysAfterPublish), reach: Number(result.reach), likes: Number(result.likes), comments: Number(result.comments), shares: Number(result.shares), followers: Number(result.newFollowers) })) : [],
        })));
        setError('');
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Marketing data could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiMode]);

  const totals = useMemo(() => posts.flatMap(post => post.results).reduce((sum, result) => ({
    reach: sum.reach + result.reach, interactions: sum.interactions + result.likes + result.comments + result.shares,
    followers: sum.followers + result.followers,
  }), { reach: 0, interactions: 0, followers: 0 }), [posts]);
  const upcoming = posts.filter(post => post.status !== 'Published').sort((a, b) => a.date.localeCompare(b.date));
  const counts = [
    { label: 'Posts in calendar', value: posts.length, icon: CalendarDays },
    { label: 'Awaiting review', value: posts.filter(post => post.status === 'In review').length, icon: Clock3 },
    { label: 'Published posts', value: posts.filter(post => post.status === 'Published').length, icon: CheckCircle2 },
    { label: 'Recorded reach', value: totals.reach.toLocaleString('en-IN'), icon: Megaphone },
  ];

  return <div className="mx-auto max-w-[1380px] space-y-5">
    <PageTitle title="Marketing overview" sub="A quick view of your content calendar, reviews, and recorded post performance." action={<Link to="/marketing" className="btn btn-primary inline-flex items-center gap-2"><PenLine size={15}/> Open marketing calendar <ArrowRight size={15}/></Link>} />
    {loading && <p className="card p-4 text-sm text-muted" role="status">Loading your marketing activity…</p>}
    {error && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">{error}</p>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {counts.map(({ label, value, icon: Icon }) => <article className="card flex items-center gap-4 p-5" key={label}>
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-pink-50 text-pink-600"><Icon size={19}/></span>
        <span><small className="block text-xs text-slate-500">{label}</small><b className="mt-1 block text-2xl text-slate-900">{value}</b></span>
      </article>)}
    </section>
    <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]">
      <section className="card p-5">
        <div className="flex items-center justify-between gap-3"><div><p className="import-eyebrow">NEXT STEPS</p><h2 className="text-lg font-bold">Content needing attention</h2></div><Link className="panel-link" to="/marketing">View calendar <ArrowRight size={14}/></Link></div>
        {upcoming.length ? <div className="mt-3 divide-y divide-slate-100">{upcoming.slice(0, 5).map(post => <div className="flex flex-wrap items-center justify-between gap-3 py-3" key={post.id}>
          <div><b className="text-sm">{post.topic}</b><small className="mt-1 block text-xs text-slate-500">{post.date} · {post.format} · {post.pillar}</small></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{post.status}</span>
        </div>)}</div> : !loading && <div className="mt-4 rounded-xl border border-dashed border-slate-200 p-5 text-sm text-slate-500">No planned posts yet. Start by adding a post to the calendar.</div>}
      </section>
      <section className="card p-5">
        <p className="import-eyebrow">PERFORMANCE</p><h2 className="text-lg font-bold">Recorded post results</h2>
        <p className="mt-1 text-sm text-slate-500">Totals use the T+2 and T+7 figures entered for published posts.</p>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center"><div className="rounded-xl bg-slate-50 p-3"><b className="block text-xl">{totals.interactions.toLocaleString('en-IN')}</b><small className="text-xs text-slate-500">Interactions</small></div><div className="rounded-xl bg-slate-50 p-3"><b className="block text-xl">{totals.followers.toLocaleString('en-IN')}</b><small className="text-xs text-slate-500">New followers</small></div><div className="rounded-xl bg-slate-50 p-3"><b className="block text-xl">{posts.filter(post => post.status === 'In review').length}</b><small className="text-xs text-slate-500">For review</small></div></div>
        <p className="mt-4 rounded-lg bg-pink-50 p-3 text-xs leading-5 text-pink-900">The CRM tracks post content, approvals, and results. Publishing to LinkedIn is still a manual step.</p>
      </section>
    </div>
  </div>;
}
