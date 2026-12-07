import React, { useCallback, useEffect, useState } from 'react';

interface Project {
  project_id: string;
  name: string;
  summary: string;
  status: string;
  next_step: string;
  repo_url: string | null;
  updated_at: string;
  pending_decisions: number;
}

interface Decision {
  decision_id: string;
  project_id: string;
  kind: 'decision' | 'approval';
  title: string;
  detail: string;
  status: 'pending' | 'approved' | 'rejected';
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface ProjectsResponse {
  projects: Project[];
  decisions: Decision[];
  counts: { total: number; working: number; blocked: number; pending_decisions: number };
}

interface ProjectsViewProps {
  authToken: string | null;
  refreshTrigger: number;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  working: { label: 'Working', cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  needs_approval: { label: 'Needs your decision', cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30' },
  blocked: { label: 'Blocked', cls: 'text-rose-300 bg-rose-500/10 border-rose-500/30' },
  idle: { label: 'Idle', cls: 'text-slate-300 bg-slate-500/10 border-slate-500/30' },
  done: { label: 'Done', cls: 'text-sky-300 bg-sky-500/10 border-sky-500/30' },
};

const STATUS_ORDER = ['needs_approval', 'blocked', 'working', 'idle', 'done'];

function timeAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({ authToken, refreshTrigger }) => {
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const headers = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/projects', { headers: headers() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    load();
  }, [load, refreshTrigger]);

  const resolve = async (id: string, outcome: 'approved' | 'rejected') => {
    setBusyId(id);
    try {
      await fetch(`/api/decisions/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ outcome, note: notes[id] || '' }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const setStatus = async (projectId: string, status: string) => {
    await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify({ status }),
    });
    await load();
  };

  if (loading && !data) {
    return <div className="h-64 bg-[#11151C] border border-[#1E2430] rounded-lg animate-pulse" />;
  }
  if (error && !data) {
    return (
      <div className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded p-3">
        Could not load projects: {error}
      </div>
    );
  }

  const projects = [...(data?.projects || [])].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
  );
  const decisions = data?.decisions || [];
  const pending = decisions.filter((d) => d.status === 'pending');
  const recent = decisions.filter((d) => d.status !== 'pending').slice(0, 5);
  const nameOf = (id: string) => data?.projects.find((p) => p.project_id === id)?.name || id;
  const counts = data?.counts;

  const tiles: { label: string; value: number; cls: string }[] = [
    { label: 'Projects', value: counts?.total ?? 0, cls: 'text-slate-100' },
    { label: 'Working now', value: counts?.working ?? 0, cls: 'text-emerald-400' },
    { label: 'Blocked', value: counts?.blocked ?? 0, cls: 'text-rose-400' },
    { label: 'Waiting on you', value: counts?.pending_decisions ?? 0, cls: 'text-amber-400' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="text-[11px] text-slate-400">{t.label}</div>
            <div className={`text-2xl font-semibold mt-1 ${t.cls}`}>{t.value}</div>
          </div>
        ))}
      </div>

      <section aria-labelledby="needs-you-title" className="space-y-3">
        <h2 id="needs-you-title" className="text-sm font-semibold text-slate-100">
          Needs your decision
        </h2>
        {pending.length === 0 ? (
          <div className="text-xs text-slate-400 bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            Nothing is waiting on you.
          </div>
        ) : (
          pending.map((d) => (
            <div key={d.decision_id} className="bg-[#11151C] border border-amber-500/30 rounded-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] text-amber-300 uppercase tracking-wide">
                    {d.kind === 'approval' ? 'Approval' : 'Decision'} · {nameOf(d.project_id)} · {timeAgo(d.created_at)}
                  </div>
                  <div className="text-sm font-medium text-slate-100 mt-0.5">{d.title}</div>
                  {d.detail && <p className="text-xs text-slate-400 mt-1">{d.detail}</p>}
                </div>
              </div>
              <input
                type="text"
                aria-label={`Note for ${d.title}`}
                placeholder="Optional note"
                value={notes[d.decision_id] || ''}
                onChange={(e) => setNotes({ ...notes, [d.decision_id]: e.target.value })}
                className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 text-xs text-slate-200"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyId === d.decision_id}
                  onClick={() => resolve(d.decision_id, 'approved')}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-md"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busyId === d.decision_id}
                  onClick={() => resolve(d.decision_id, 'rejected')}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-700/60 hover:bg-slate-600/60 disabled:opacity-50 rounded-md"
                >
                  Reject
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="all-projects-title" className="space-y-3">
        <h2 id="all-projects-title" className="text-sm font-semibold text-slate-100">
          All projects
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {projects.map((p) => {
            const st = STATUS_STYLES[p.status] || STATUS_STYLES.idle;
            return (
              <div key={p.project_id} className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-sm font-medium text-slate-100 truncate">{p.name}</div>
                  <span className={`text-[11px] px-2 py-0.5 rounded border whitespace-nowrap ${st.cls}`}>{st.label}</span>
                </div>
                {p.summary && <p className="text-xs text-slate-400">{p.summary}</p>}
                {p.next_step && (
                  <p className="text-xs text-slate-300">
                    <span className="text-slate-500">Next: </span>
                    {p.next_step}
                  </p>
                )}
                <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                  <span>
                    Updated {timeAgo(p.updated_at)}
                    {p.pending_decisions > 0 ? ` · ${p.pending_decisions} waiting on you` : ''}
                  </span>
                  <span className="flex items-center gap-3">
                    {p.repo_url && (
                      <a href={p.repo_url} target="_blank" rel="noreferrer" className="text-indigo-400 hover:text-indigo-300">
                        Repo
                      </a>
                    )}
                    <select
                      aria-label={`Status for ${p.name}`}
                      value={p.status}
                      onChange={(e) => setStatus(p.project_id, e.target.value)}
                      className="bg-[#0B0D11] border border-[#1E2430] rounded px-1.5 py-0.5 text-[11px] text-slate-300"
                    >
                      {STATUS_ORDER.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_STYLES[s].label}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {recent.length > 0 && (
        <section aria-labelledby="recent-title" className="space-y-2">
          <h2 id="recent-title" className="text-sm font-semibold text-slate-100">
            Recently decided
          </h2>
          <ul className="bg-[#11151C] border border-[#1E2430] rounded-lg divide-y divide-[#1E2430]">
            {recent.map((d) => (
              <li key={d.decision_id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-3">
                <span className="text-slate-300 truncate">
                  {nameOf(d.project_id)} · {d.title}
                </span>
                <span className={d.status === 'approved' ? 'text-emerald-400' : 'text-slate-400'}>
                  {d.status === 'approved' ? 'Approved' : 'Rejected'}
                  {d.resolved_at ? ` · ${timeAgo(d.resolved_at)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
