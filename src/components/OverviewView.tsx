import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { OverviewResponse, TimeRangeKey, NavTab } from '../types/telemetry';

interface OverviewViewProps {
  data: OverviewResponse | null;
  loading: boolean;
  timeRange: TimeRangeKey;
  customStart: string;
  customEnd: string;
  onTimeRangeChange: (range: TimeRangeKey) => void;
  onCustomDateChange: (start: string, end: string) => void;
  onNavigate: (tab: NavTab, contextId?: string) => void;
  onOpenIngestModal: () => void;
}

const TIME_RANGES: { key: TimeRangeKey; label: string }[] = [
  { key: '15m', label: 'Last 15m' },
  { key: '1h', label: 'Last 1h' },
  { key: '24h', label: 'Last 24h' },
  { key: '7d', label: 'Last 7d' },
  { key: '30d', label: 'Last 30d' },
  { key: 'custom', label: 'Custom Range' },
];

export const OverviewView: React.FC<OverviewViewProps> = ({
  data,
  loading,
  timeRange,
  customStart,
  customEnd,
  onTimeRangeChange,
  onCustomDateChange,
  onNavigate,
  onOpenIngestModal,
}) => {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="h-24 bg-[#11151C] border border-[#1E2430] rounded-lg p-4 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const m = data?.metrics;
  const ollama = data?.ollama_status;
  const timeline = data?.charts.timeline || [];
  const toolFreq = data?.charts.tool_frequency || [];
  const modelDist = data?.charts.model_distribution || [];
  const recentEvents = data?.recent_events || [];

  return (
    <div className="space-y-6">
      {/* Toolbar: Time Filter Segmented Control + Custom Date Inputs */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#11151C] border border-[#1E2430] rounded-lg px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span className="font-medium text-slate-200">Telemetry Window</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            Pi Host 192.168.4.80:3000
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            Deduplicated Requests ({m?.deduplicated_duplicates_prevented ?? 0} duplicate logs merged)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[#0B0D11] border border-[#1E2430] rounded-md p-0.5" role="group" aria-label="Time range filter">
            {TIME_RANGES.map((tr) => (
              <button
                key={tr.key}
                type="button"
                onClick={() => onTimeRangeChange(tr.key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  timeRange === tr.key
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tr.label}
              </button>
            ))}
          </div>

          {timeRange === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="datetime-local"
                aria-label="Custom start time"
                value={customStart}
                onChange={(e) => onCustomDateChange(e.target.value, customEnd)}
                className="bg-[#0B0D11] border border-[#1E2430] rounded px-2 py-1 text-xs text-slate-200 font-mono"
              />
              <span className="text-xs text-slate-500">to</span>
              <input
                type="datetime-local"
                aria-label="Custom end time"
                value={customEnd}
                onChange={(e) => onCustomDateChange(customStart, e.target.value)}
                className="bg-[#0B0D11] border border-[#1E2430] rounded px-2 py-1 text-xs text-slate-200 font-mono"
              />
            </div>
          )}
        </div>
      </div>

      {/* 10 Required Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Agent Sessions</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
            {m?.total_sessions.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · SQLite sessions
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Active Sessions</div>
          <div className="mt-1.5 text-2xl font-semibold text-emerald-400 font-mono tabular-nums">
            {m?.active_sessions.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · Open Hermes loops
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total LLM Requests</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
            {m?.total_llm_requests.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · Correlation-deduped
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Tool Calls</div>
          <div className="mt-1.5 text-2xl font-semibold text-purple-400 font-mono tabular-nums">
            {m?.total_tool_calls.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · Shell / MCP / Python
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Input Tokens</div>
          <div className="mt-1.5 text-2xl font-semibold text-sky-400 font-mono tabular-nums">
            {m?.input_tokens.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · Prompt eval tokens
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Output Tokens</div>
          <div className="mt-1.5 text-2xl font-semibold text-indigo-400 font-mono tabular-nums">
            {m?.output_tokens.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Measured · Completion tokens
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Tokens</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
            {m?.total_tokens.toLocaleString() ?? '0'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Calculated · Zero double-count
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Avg Inference Latency</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-100 font-mono tabular-nums">
            {m?.avg_inference_latency_ms !== null && m?.avg_inference_latency_ms !== undefined
              ? `${(m.avg_inference_latency_ms / 1000).toFixed(2)}s`
              : 'Unavailable'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Calculated · {m?.avg_inference_latency_ms ?? 0} ms mean
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Error Rate</div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              (m?.error_rate_pct ?? 0) > 5 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {m?.error_rate_pct ?? 0}%
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Calculated · LLM + Tool failures
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Ollama Status (Mac M1)</div>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`text-base font-semibold font-mono ${
                ollama?.reachable ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {ollama?.reachable ? 'Connected' : 'LAN Standby'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono truncate" title={ollama?.endpoint}>
            192.168.4.46:11434 · {ollama?.reachable ? `${ollama.latency_ms}ms` : 'Persisted DB'}
          </div>
        </div>
      </div>

      {/* Row 1 Charts: Token Consumption Over Time + Input vs Output Tokens */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Token Consumption Over Time</h2>
              <p className="text-xs text-slate-400">
                Deduplicated prompt and completion tokens across Hermes Agent and Ollama logs
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('token-analytics')}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap shrink-0"
            >
              Inspect Token Accounting →
            </button>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeline}>
                <defs>
                  <linearGradient id="colorInput" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="colorOutput" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#818CF8" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#818CF8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="input_tokens"
                  name="Input Tokens"
                  stroke="#38BDF8"
                  fillOpacity={1}
                  fill="url(#colorInput)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="output_tokens"
                  name="Output Tokens"
                  stroke="#818CF8"
                  fillOpacity={1}
                  fill="url(#colorOutput)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Input vs Output Tokens by Model</h2>
            <p className="text-xs text-slate-400">Model usage distribution across local Qwen models</p>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={modelDist} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis type="number" stroke="#64748B" fontSize={11} />
                <YAxis dataKey="model" type="category" stroke="#94A3B8" fontSize={11} width={150} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="input_tokens" name="Input Tokens" stackId="a" fill="#38BDF8" radius={[0, 0, 0, 0]} />
                <Bar dataKey="output_tokens" name="Output Tokens" stackId="a" fill="#A855F7" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 2 Charts: Requests & Tool Activity Per Window + Inference Speed Over Time + Tool Invocation Frequency */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Requests & Agent Activity Timeline</h2>
            <p className="text-xs text-slate-400">LLM requests vs tool executions per interval</p>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="requests" name="LLM Requests" fill="#6366F1" radius={[3, 3, 0, 0]} />
                <Bar dataKey="tool_calls" name="Tool Executions" fill="#10B981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">Inference Speed Over Time (Tokens/sec)</h2>
            <p className="text-xs text-slate-400">Measured generation throughput from Mac M1 Ollama</p>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} unit=" t/s" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="avg_tps"
                  name="Tokens / sec"
                  stroke="#A855F7"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#A855F7' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Tool Invocation Frequency</h2>
              <p className="text-xs text-slate-400">Most invoked Hermes tools in active window</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tool-monitoring')}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap shrink-0"
            >
              All Tools →
            </button>
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={toolFreq}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="name" stroke="#64748B" fontSize={10} />
                <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="count" name="Invocations" fill="#8B5CF6" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Live Agent Activity Preview Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 border-b border-[#1E2430]">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Recent Correlated Agent Events</h2>
            <p className="text-xs text-slate-400">
              Real-time stream from SQLite WAL & WebSocket telemetry bus
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenIngestModal}
              className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Ingest Telemetry Event
            </button>
            <button
              type="button"
              onClick={() => onNavigate('live-activity')}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0D11] border border-[#1E2430] hover:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Open Full Stream →
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Agent</th>
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4">Event Category</th>
                <th className="py-2.5 px-4">Tool</th>
                <th className="py-2.5 px-4 text-right">Duration</th>
                <th className="py-2.5 px-4 text-right">Tokens (In / Out)</th>
                <th className="py-2.5 px-4">Status · Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {recentEvents.map((ev) => (
                <tr key={ev.event_id} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums">
                    <button
                      type="button"
                      onClick={() => onNavigate('sessions', ev.session_id)}
                      className="text-indigo-400 hover:underline"
                    >
                      {ev.session_id}
                    </button>
                  </td>
                  <td className="py-2.5 px-4 text-slate-200">{ev.agent_name}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-300">{ev.model}</td>
                  <td className="py-2.5 px-4 text-slate-200 font-medium">{ev.event_type}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-400">{ev.tool_name || '—'}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {ev.duration_ms !== null ? `${ev.duration_ms.toLocaleString()} ms` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {ev.input_tokens !== null || ev.output_tokens !== null
                      ? `${(ev.input_tokens ?? 0).toLocaleString()} / ${(ev.output_tokens ?? 0).toLocaleString()}`
                      : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                    <span
                      className={
                        ev.status === 'error'
                          ? 'text-rose-400 font-medium'
                          : ev.status === 'warning'
                            ? 'text-amber-400 font-medium'
                            : 'text-emerald-400 font-medium'
                      }
                    >
                      {ev.status}
                    </span>
                    <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                    <span className="text-slate-500">{ev.provenance}</span>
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
