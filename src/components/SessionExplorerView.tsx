import React, { useEffect, useState } from 'react';
import type { NavTab } from '../types/telemetry';

interface SessionExplorerViewProps {
  authToken: string | null;
  refreshTrigger: number;
  initialSessionId?: string | null;
  onNavigate: (tab: NavTab, contextId?: string) => void;
}

export const SessionExplorerView: React.FC<SessionExplorerViewProps> = ({
  authToken,
  refreshTrigger,
  initialSessionId,
  onNavigate,
}) => {
  const [sessions, setSessions] = useState<any[]>([]);
  const [search, setSearch] = useState<string>('');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId || null);
  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (initialSessionId) {
      setSelectedSessionId(initialSessionId);
    }
  }, [initialSessionId]);

  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch('/api/sessions', { headers })
      .then((r) => r.json())
      .then((json) => {
        if (active) {
          const list = json.sessions || [];
          setSessions(list);
          if (!selectedSessionId && list.length > 0) {
            setSelectedSessionId(list[0].session_id);
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authToken, refreshTrigger]);

  useEffect(() => {
    if (!selectedSessionId) return;
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch(`/api/sessions/${encodeURIComponent(selectedSessionId)}`, { headers })
      .then((r) => r.json())
      .then((json) => {
        if (active) setDetail(json);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedSessionId, authToken, refreshTrigger]);

  const filteredSessions = sessions.filter((s) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.session_id.toLowerCase().includes(q) ||
      (s.title || '').toLowerCase().includes(q) ||
      s.primary_model.toLowerCase().includes(q) ||
      s.agent_name.toLowerCase().includes(q)
    );
  });

  if (loading && sessions.length === 0) {
    return <div className="h-64 bg-[#11151C] border border-[#1E2430] rounded-lg animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      {/* Search Bar & Session Explorer Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="p-4 border-b border-[#1E2430] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Hermes Agent Session Explorer</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Select any session row to inspect its event timeline, LLM requests, tool invocations, latency breakdown, and redacted payloads.
            </p>
          </div>
          <div className="w-full sm:w-80">
            <input
              type="text"
              aria-label="Search sessions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search session ID, title, model..."
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Conversation Title</th>
                <th className="py-2.5 px-4">Start Time</th>
                <th className="py-2.5 px-4">Last Activity</th>
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4 text-right">Requests</th>
                <th className="py-2.5 px-4 text-right">Total Tokens</th>
                <th className="py-2.5 px-4 text-right">Tool Calls</th>
                <th className="py-2.5 px-4 text-right">Duration</th>
                <th className="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {filteredSessions.map((s) => {
                const isSelected = s.session_id === selectedSessionId;
                return (
                  <tr
                    key={s.session_id}
                    onClick={() => setSelectedSessionId(s.session_id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-indigo-950/35' : 'hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="py-3 px-4 font-mono font-semibold text-indigo-400 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedSessionId(s.session_id)}
                        className="text-left hover:underline"
                      >
                        {s.session_id}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-100 font-medium">
                      {s.title || 'Untitled Agent Session'}
                      <div className="text-[11px] text-slate-500 font-normal">Agent: {s.agent_name}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(s.start_time).toLocaleTimeString()}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(s.last_activity).toLocaleTimeString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-sky-400 whitespace-nowrap">{s.primary_model}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">{s.total_requests}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-100 font-semibold">
                      {s.total_tokens.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-purple-300">
                      {s.tool_calls_count}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {s.duration_seconds}s
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          s.status === 'error'
                            ? 'text-rose-400 font-medium'
                            : s.status === 'active'
                              ? 'text-emerald-400 font-medium'
                              : 'text-slate-400 font-medium'
                        }
                      >
                        {s.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Session Inspection View */}
      {detail && detail.session && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E2430] pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
                <span className="text-indigo-400 font-semibold">{detail.session.session_id}</span>
                <span aria-hidden="true">·</span>
                <span>{detail.session.agent_name}</span>
                <span aria-hidden="true">·</span>
                <span>Model {detail.session.primary_model}</span>
                <span aria-hidden="true">·</span>
                <span>Secrets & Env Vars Redacted</span>
              </div>
              <h3 className="text-base font-semibold text-slate-100 mt-1">
                {detail.session.title || detail.session.session_id}
              </h3>
            </div>
            {detail.spans && detail.spans.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('distributed-tracing', detail.spans[0].trace_id)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors"
              >
                Open Distributed Trace Waterfall →
              </button>
            )}
          </div>

          {/* Latency & Token Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3">
              <div className="text-[11px] text-slate-400">Correlated LLM Calls</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-slate-100">
                {detail.token_usage?.length ?? 0}
              </div>
            </div>
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3">
              <div className="text-[11px] text-slate-400">Deduplicated Tokens</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-sky-400">
                {(detail.token_usage || []).reduce((acc: number, r: any) => acc + r.total_tokens, 0).toLocaleString()}
              </div>
            </div>
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3">
              <div className="text-[11px] text-slate-400">Tool Executions</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-purple-400">
                {detail.tool_calls?.length ?? 0}
              </div>
            </div>
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3">
              <div className="text-[11px] text-slate-400">Recorded Errors</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-rose-400">
                {detail.errors?.length ?? 0}
              </div>
            </div>
          </div>

          {/* Session Timeline & Tool Calls Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div>
              <h4 className="text-xs font-semibold text-slate-300 mb-3">
                Chronological Event Timeline ({detail.events?.length ?? 0})
              </h4>
              <div className="space-y-2.5">
                {(detail.events || []).map((ev: any) => (
                  <div
                    key={ev.event_id}
                    className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-200">{ev.event_type}</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {new Date(ev.timestamp).toLocaleTimeString()} · {ev.duration_ms !== null ? `${ev.duration_ms}ms` : 'instant'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      Correlation: {ev.correlation_id}
                      {ev.tool_name ? ` · Tool: ${ev.tool_name}` : ''}
                      {ev.input_tokens ? ` · Tokens: ${ev.input_tokens} in / ${ev.output_tokens ?? 0} out` : ''}
                    </div>
                    <pre className="text-[11px] font-mono text-slate-400 bg-[#11151C] p-2 rounded overflow-x-auto">
                      {ev.payload_redacted}
                    </pre>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-5">
              <div>
                <h4 className="text-xs font-semibold text-slate-300 mb-3">
                  LLM Latency & Evaluation Breakdown
                </h4>
                <div className="space-y-2.5">
                  {(detail.llm_requests || []).map((req: any) => (
                    <div
                      key={req.request_id}
                      className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-sky-400">
                          {req.model} ({req.source} · {req.provenance})
                        </span>
                        <span className="font-mono tabular-nums text-slate-200">
                          {req.total_duration_ms.toLocaleString()} ms total
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                        <span>Load: {req.load_duration_ms ?? 'N/A'}ms</span>
                        <span>Prompt Eval: {req.prompt_eval_duration_ms ?? 'N/A'}ms</span>
                        <span>Eval: {req.eval_duration_ms ?? 'N/A'}ms</span>
                        <span>TTFT: {req.ttft_ms ?? 'N/A'}ms</span>
                        <span className="text-purple-400">Speed: {req.tokens_per_sec ?? 'N/A'} t/s</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-300 mb-3">
                  Tool Executions & Errors
                </h4>
                <div className="space-y-2.5">
                  {(detail.tool_calls || []).map((tc: any) => (
                    <div
                      key={tc.tool_call_id}
                      className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-purple-300">
                          {tc.tool_name} ({tc.tool_category})
                        </span>
                        <span className="font-mono tabular-nums text-slate-300">{tc.duration_ms} ms</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 break-all">
                        Args (Redacted): {tc.arguments_redacted}
                      </div>
                      {tc.error_message && (
                        <div className="font-mono text-[11px] text-rose-400">
                          Error: {tc.error_message}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
