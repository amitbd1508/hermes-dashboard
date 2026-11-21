import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { NavTab } from '../types/telemetry';

interface TokenAnalyticsViewProps {
  authToken: string | null;
  refreshTrigger: number;
  onNavigate: (tab: NavTab, contextId?: string) => void;
}

export const TokenAnalyticsView: React.FC<TokenAnalyticsViewProps> = ({
  authToken,
  refreshTrigger,
  onNavigate,
}) => {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch('/api/tokens', { headers })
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

  const s = data?.summary;
  const bySession = data?.by_session || [];
  const byHour = data?.by_hour || [];
  const dedupedRecords = data?.deduplicated_records || [];

  return (
    <div className="space-y-6">
      {/* Deduplication Guarantee Banner */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Correlation-Deduplicated Token Accounting
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Requests appearing in both Hermes Agent logs and Ollama response metadata are merged by unique <code className="text-indigo-300">correlation_id</code>. Measured Ollama token counts always supersede estimated counts.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-emerald-400">
          {data?.raw_record_count ?? 0} Raw Log Entries → {dedupedRecords.length} Unique Requests ({s?.deduplicated_duplicates_prevented ?? 0} Duplicates Prevented)
        </div>
      </div>

      {/* Token Accounting KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Input Tokens</div>
          <div className="mt-1.5 text-xl font-semibold text-sky-400 font-mono tabular-nums">
            {s?.total_input_tokens?.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Measured · Prompt tokens</div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Output Tokens</div>
          <div className="mt-1.5 text-xl font-semibold text-indigo-400 font-mono tabular-nums">
            {s?.total_output_tokens?.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Measured · Completion tokens</div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Reasoning Tokens</div>
          <div className="mt-1.5 text-xl font-semibold text-purple-400 font-mono tabular-nums">
            {s?.total_reasoning_tokens !== null && s?.total_reasoning_tokens !== undefined
              ? s.total_reasoning_tokens.toLocaleString()
              : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {s?.reasoning_provenance ?? 'unavailable'} · CoT / <code className="font-mono">&lt;think&gt;</code>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Cached Tokens</div>
          <div className="mt-1.5 text-xl font-semibold text-emerald-400 font-mono tabular-nums">
            {s?.total_cached_tokens !== null && s?.total_cached_tokens !== undefined
              ? s.total_cached_tokens.toLocaleString()
              : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {s?.cached_provenance ?? 'unavailable'} · KV cache hits
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Avg Tokens / Request</div>
          <div className="mt-1.5 text-xl font-semibold text-slate-100 font-mono tabular-nums">
            {s?.avg_tokens_per_request?.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Calculated · Per unique request</div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Max Context Usage</div>
          <div className="mt-1.5 text-xl font-semibold text-amber-400 font-mono tabular-nums">
            {s?.max_context_utilization_pct !== null && s?.max_context_utilization_pct !== undefined
              ? `${s.max_context_utilization_pct}%`
              : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Calculated · 64k window peak</div>
        </div>
      </div>

      {/* Token Consumption Timeline & Hourly Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Tokens Per Hour Timeline</h3>
            <p className="text-xs text-slate-400">Hourly input, output, reasoning, and cached token volume</p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={byHour}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="hour" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Area type="monotone" dataKey="input_tokens" name="Input Tokens" stroke="#38BDF8" fill="#38BDF8" fillOpacity={0.2} />
                <Area type="monotone" dataKey="output_tokens" name="Output Tokens" stroke="#818CF8" fill="#818CF8" fillOpacity={0.25} />
                <Area type="monotone" dataKey="cached_tokens" name="Cached Tokens" stroke="#10B981" fill="#10B981" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Tokens Per Session Breakdown</h3>
            <p className="text-xs text-slate-400">Input vs output token footprint across Hermes sessions</p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bySession}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="session_id" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="input_tokens" name="Input Tokens" stackId="a" fill="#38BDF8" />
                <Bar dataKey="output_tokens" name="Output Tokens" stackId="a" fill="#818CF8" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Session-Level Token Ledger Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">Session-Level Token Breakdown</h3>
          <p className="text-xs text-slate-400">Click any session ID to open its full timeline and latency breakdown</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Primary Model</th>
                <th className="py-2.5 px-4 text-right">Unique Requests</th>
                <th className="py-2.5 px-4 text-right">Input Tokens</th>
                <th className="py-2.5 px-4 text-right">Output Tokens</th>
                <th className="py-2.5 px-4 text-right">Reasoning Tokens</th>
                <th className="py-2.5 px-4 text-right">Cached Tokens</th>
                <th className="py-2.5 px-4 text-right">Total Tokens</th>
                <th className="py-2.5 px-4 text-right">Peak Context %</th>
                <th className="py-2.5 px-4">Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {bySession.map((row: any) => (
                <tr key={row.session_id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-2.5 px-4 font-mono">
                    <button
                      type="button"
                      onClick={() => onNavigate('sessions', row.session_id)}
                      className="text-indigo-400 hover:underline"
                    >
                      {row.session_id}
                    </button>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-300">{row.model}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">{row.requests}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-sky-400">
                    {row.input_tokens.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-indigo-400">
                    {row.output_tokens.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {row.reasoning_tokens !== null ? row.reasoning_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-400">
                    {row.cached_tokens !== null ? row.cached_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-100">
                    {row.total_tokens.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {row.max_context_pct !== null ? `${row.max_context_pct}%` : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400">{row.provenance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Request-Level Correlation & Deduplication Ledger */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">
            Request Correlation & Deduplication Audit Log
          </h3>
          <p className="text-xs text-slate-400">
            Verifies how requests logged by both Hermes Agent and Ollama are deduplicated by correlation ID
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Correlation ID</th>
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4">Merged Sources</th>
                <th className="py-2.5 px-4 text-right">Prompt</th>
                <th className="py-2.5 px-4 text-right">Completion</th>
                <th className="py-2.5 px-4 text-right">Reasoning</th>
                <th className="py-2.5 px-4 text-right">Cached</th>
                <th className="py-2.5 px-4 text-right">Speed</th>
                <th className="py-2.5 px-4">Provenance · Dedup Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {dedupedRecords.map((rec: any) => (
                <tr key={rec.correlation_id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-2.5 px-4 font-mono text-indigo-400">{rec.correlation_id}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-300">{rec.session_id}</td>
                  <td className="py-2.5 px-4 font-mono text-sky-400">{rec.model}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-300">
                    {rec.sources.join(' + ')}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                    {rec.prompt_tokens.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                    {rec.completion_tokens.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                    {rec.reasoning_tokens !== null ? rec.reasoning_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-400">
                    {rec.cached_tokens !== null ? rec.cached_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-purple-400">
                    {rec.tokens_per_sec !== null ? `${rec.tokens_per_sec} t/s` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                    <span className="text-emerald-400 font-medium">{rec.provenance}</span>
                    <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                    <span>{rec.deduplicated ? 'Merged duplicate logs' : 'Single source'}</span>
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
