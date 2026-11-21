import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { NavTab } from '../types/telemetry';

interface ToolMonitoringViewProps {
  authToken: string | null;
  refreshTrigger: number;
  onNavigate: (tab: NavTab, contextId?: string) => void;
}

const TOOL_CATEGORIES = ['all', 'Shell', 'Terminal', 'Browser', 'Python', 'MCP', 'Skills', 'Sub-agents'];

export const ToolMonitoringView: React.FC<ToolMonitoringViewProps> = ({
  authToken,
  refreshTrigger,
  onNavigate,
}) => {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch('/api/tools', { headers })
      .then((r) => r.json())
      .then((json) => {
        if (active) {
          setData(json);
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

  if (loading && !data) {
    return <div className="h-64 bg-[#11151C] border border-[#1E2430] rounded-lg animate-pulse" />;
  }

  const allCalls = data?.tool_calls || [];
  const rankings = data?.rankings || [];
  const slowest = data?.slowest || [];
  const failed = data?.failed || [];

  const filteredCalls =
    selectedCategory === 'all'
      ? allCalls
      : allCalls.filter((c: any) => c.tool_category === selectedCategory);

  return (
    <div className="space-y-6">
      {/* Category Filter Toolbar */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Hermes Tool Invocation & Sub-Agent Observability
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Monitors Shell, Terminal, Browser, Python, MCP, Skills, and Sub-agents with automatic secret redaction and OpenTelemetry trace linking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tool category filter">
          {TOOL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === cat
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#0B0D11] text-slate-400 hover:text-slate-200 border border-[#1E2430]'
              }`}
            >
              {cat === 'all' ? 'All Tools' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Rankings, Slowest Tools, Failed Tool Calls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-100">Tool Usage Ranking</h3>
            <p className="text-xs text-slate-400">Most frequently invoked tools across Hermes sessions</p>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rankings} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis type="number" stroke="#64748B" fontSize={11} allowDecimals={false} />
                <YAxis dataKey="tool_name" type="category" stroke="#94A3B8" fontSize={11} width={155} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="invocations" name="Invocations" fill="#8B5CF6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-100">Slowest Tool Invocations</h3>
            <p className="text-xs text-slate-400">Highest execution latency calls</p>
          </div>
          <div className="divide-y divide-[#1E2430] text-xs">
            {slowest.map((tc: any) => (
              <div key={tc.tool_call_id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-mono font-medium text-slate-200">{tc.tool_name}</div>
                  <div className="text-[11px] text-slate-500">
                    {tc.tool_category} · Session {tc.session_id}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono tabular-nums text-amber-400 font-semibold">
                    {tc.duration_ms.toLocaleString()} ms
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('distributed-tracing', tc.trace_id)}
                    className="text-[11px] text-indigo-400 hover:underline"
                  >
                    Inspect Trace →
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-100">Failed Tool Calls ({failed.length})</h3>
            <p className="text-xs text-slate-400">Non-zero exit codes, timeouts, and exceptions</p>
          </div>
          {failed.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Zero failed tool executions recorded.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2430] text-xs">
              {failed.map((tc: any) => (
                <div key={tc.tool_call_id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-rose-400">{tc.tool_name}</span>
                    <span className="font-mono tabular-nums text-slate-400">{tc.duration_ms} ms</span>
                  </div>
                  <div className="text-slate-300 text-[11px] font-mono">
                    {tc.error_message || 'Execution failed'}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>Session {tc.session_id}</span>
                    <button
                      type="button"
                      onClick={() => onNavigate('distributed-tracing', tc.trace_id)}
                      className="text-indigo-400 hover:underline"
                    >
                      Open Trace {tc.trace_id} →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full Tool Invocation Ledger */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">
            Tool Invocation History ({filteredCalls.length})
          </h3>
          <p className="text-xs text-slate-400">
            Arguments are automatically redacted for API keys, Bearer tokens, and credentials. Click any trace ID to inspect its waterfall.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Tool Name · Category</th>
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Start Time</th>
                <th className="py-2.5 px-4 text-right">Duration</th>
                <th className="py-2.5 px-4">Redacted Arguments</th>
                <th className="py-2.5 px-4">Status / Error</th>
                <th className="py-2.5 px-4 text-right">LLM Trace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {filteredCalls.map((tc: any) => (
                <tr key={tc.tool_call_id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div className="font-mono font-semibold text-purple-300">{tc.tool_name}</div>
                    <div className="text-[11px] text-slate-500">{tc.tool_category}</div>
                  </td>
                  <td className="py-3 px-4 font-mono">
                    <button
                      type="button"
                      onClick={() => onNavigate('sessions', tc.session_id)}
                      className="text-indigo-400 hover:underline"
                    >
                      {tc.session_id}
                    </button>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {new Date(tc.start_time).toLocaleTimeString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">
                    {tc.duration_ms.toLocaleString()} ms
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-300 max-w-md truncate" title={tc.arguments_redacted}>
                    {tc.arguments_redacted}
                  </td>
                  <td className="py-3 px-4">
                    <span className={tc.status === 'error' ? 'text-rose-400 font-medium' : 'text-emerald-400 font-medium'}>
                      {tc.status}
                    </span>
                    {tc.error_message && (
                      <div className="text-[11px] text-rose-300 font-mono mt-0.5 max-w-xs truncate" title={tc.error_message}>
                        {tc.error_message}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onNavigate('distributed-tracing', tc.trace_id)}
                      className="px-2.5 py-1 text-xs font-mono text-indigo-300 bg-[#0B0D11] border border-[#1E2430] hover:border-indigo-500/50 rounded transition-colors"
                    >
                      {tc.trace_id} →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
