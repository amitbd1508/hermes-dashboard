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

interface LLMMonitoringViewProps {
  authToken: string | null;
  refreshTrigger: number;
}

export const LLMMonitoringView: React.FC<LLMMonitoringViewProps> = ({ authToken, refreshTrigger }) => {
  const [data, setData] = useState<{ models: any[]; deduplicated_requests: any[] } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch('/api/llm-analytics', { headers })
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

  const models = data?.models || [];
  const requests = data?.deduplicated_requests || [];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Local LLM Inference & Dynamically Discovered Ollama Models
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Models discovered dynamically from Mac M1 Ollama (192.168.4.46:11434) and ingested Hermes telemetry logs. Distinguishes actual measured counts from estimates.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
          <span>Discovered Models: {models.length}</span>
          <span aria-hidden="true">·</span>
          <span>Correlated Requests: {requests.length}</span>
        </div>
      </div>

      {/* Model Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Generation Speed Comparison (Tokens / sec)</h3>
            <p className="text-xs text-slate-400">Measured eval throughput across discovered local Qwen models</p>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={models}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="model_name" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} unit=" t/s" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="avg_tokens_per_sec" name="Avg Tokens/sec" fill="#A855F7" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Time to First Token (TTFT) & Average Latency (ms)</h3>
            <p className="text-xs text-slate-400">Prompt evaluation TTFT vs full generation latency</p>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={models}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis dataKey="model_name" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#64748B" fontSize={11} unit=" ms" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="avg_ttft_ms" name="Avg TTFT (ms)" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="avg_latency_ms" name="Avg Total Latency (ms)" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Comprehensive Model Analytics Matrix */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">Discovered Model Telemetry Matrix</h3>
          <p className="text-xs text-slate-400">
            Complete breakdown of prompt, completion, reasoning, and cached tokens with provenance verification
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Model Name</th>
                <th className="py-2.5 px-4">Provider · Quant</th>
                <th className="py-2.5 px-4 text-right">Requests (Meas / Est)</th>
                <th className="py-2.5 px-4 text-right">Prompt Tokens</th>
                <th className="py-2.5 px-4 text-right">Completion Tokens</th>
                <th className="py-2.5 px-4 text-right">Reasoning Tokens</th>
                <th className="py-2.5 px-4 text-right">Cached Tokens</th>
                <th className="py-2.5 px-4 text-right">Tokens / sec</th>
                <th className="py-2.5 px-4 text-right">Avg TTFT</th>
                <th className="py-2.5 px-4 text-right">Total Duration</th>
                <th className="py-2.5 px-4 text-right">Avg Latency</th>
                <th className="py-2.5 px-4 text-right">Errors</th>
                <th className="py-2.5 px-4 text-right">Peak Context Util</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {models.map((m) => (
                <tr key={m.model_name} className="hover:bg-slate-800/30 transition-colors">
                  <td className="py-3 px-4 font-mono font-semibold text-slate-100 whitespace-nowrap">
                    {m.model_name}
                    <div className="text-[11px] font-normal text-slate-500">
                      {m.is_loaded ? 'Loaded in VRAM' : 'On Disk'} · {m.discovered_from}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-slate-300 whitespace-nowrap">
                    <span>{m.provider}</span>
                    {m.parameter_size && (
                      <>
                        <span aria-hidden="true" className="mx-1 text-slate-600">·</span>
                        <span className="font-mono text-slate-400">{m.parameter_size}</span>
                      </>
                    )}
                    {m.quantization_level && (
                      <>
                        <span aria-hidden="true" className="mx-1 text-slate-600">·</span>
                        <span className="font-mono text-slate-400">{m.quantization_level}</span>
                      </>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                    {m.request_count} ({m.measured_requests}M / {m.estimated_requests}E)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-sky-400">
                    {m.prompt_tokens.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-indigo-400">
                    {m.completion_tokens.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                    {m.reasoning_tokens !== null ? m.reasoning_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400">
                    {m.cached_tokens !== null ? m.cached_tokens.toLocaleString() : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-purple-400 font-semibold">
                    {m.avg_tokens_per_sec !== null ? `${m.avg_tokens_per_sec} t/s` : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                    {m.avg_ttft_ms !== null ? `${m.avg_ttft_ms} ms` : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                    {(m.total_duration_ms / 1000).toFixed(1)}s
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                    {m.avg_latency_ms !== null ? `${(m.avg_latency_ms / 1000).toFixed(2)}s` : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    <span className={m.error_count > 0 ? 'text-rose-400 font-semibold' : 'text-slate-400'}>
                      {m.error_count}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                    {m.max_context_utilization_pct !== null
                      ? `${m.max_context_utilization_pct}% of ${(m.context_window / 1024).toFixed(0)}k`
                      : 'Unavailable'}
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
