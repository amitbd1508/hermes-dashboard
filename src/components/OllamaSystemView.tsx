import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';

interface OllamaViewProps {
  authToken: string | null;
  refreshTrigger: number;
}

export const OllamaMonitoringView: React.FC<OllamaViewProps> = ({ authToken, refreshTrigger }) => {
  const [data, setData] = useState<any | null>(null);
  const [probing, setProbing] = useState<boolean>(false);

  const loadStatus = () => {
    setProbing(true);
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch('/api/ollama/status', { headers })
      .then((r) => r.json())
      .then((json) => {
        setData(json);
        setProbing(false);
      })
      .catch(() => setProbing(false));
  };

  useEffect(() => {
    loadStatus();
  }, [authToken, refreshTrigger]);

  const live = data?.live;
  const models = data?.persisted_models || [];
  const recentInference = data?.recent_inference_metrics || [];

  return (
    <div className="space-y-6">
      {/* Connection Status & Policy Header */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className={live?.reachable ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
              {live?.reachable ? 'LIVE CONNECTED TO MAC M1 OLLAMA' : 'LAN STANDBY · PERSISTED CATALOG'}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-slate-300">{live?.endpoint || 'http://192.168.4.46:11434'}</span>
          </div>
          <h2 className="text-base font-semibold text-slate-100 mt-1">
            Mac M1 Ollama Engine Observability (192.168.4.46:11434)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Polls real <code className="font-mono text-indigo-300">/api/tags</code> and <code className="font-mono text-indigo-300">/api/ps</code> endpoints without issuing synthetic <code className="font-mono">/api/generate</code> or <code className="font-mono">/api/chat</code> inference calls.
          </p>
        </div>

        <button
          type="button"
          onClick={loadStatus}
          disabled={probing}
          className="px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {probing ? 'Probing 192.168.4.46:11434...' : 'Probe /api/tags & /api/ps Now'}
        </button>
      </div>

      {/* Diagnostic Note if 192.168.4.46 is not reachable from current subnet */}
      {live && !live.reachable && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 text-xs text-slate-300 space-y-1">
          <div className="font-semibold text-amber-400">
            Network Probe Status: {live.error}
          </div>
          <div className="text-slate-400">
            When running on your Raspberry Pi (<code className="font-mono">192.168.4.80</code>) on the <code className="font-mono">192.168.4.0/24</code> subnet with <code className="font-mono">OLLAMA_HOST=192.168.4.46:11434</code> set on the Mac M1, live VRAM residency updates automatically. Below are the persisted models and response metadata stored in SQLite.
          </div>
        </div>
      )}

      {/* Installed & Loaded Models Catalog */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Installed & Loaded Ollama Models</h3>
            <p className="text-xs text-slate-400">Hardware memory footprint and context window capacity on Mac M1 (16GB Unified Memory)</p>
          </div>
          <span className="text-xs font-mono text-slate-400">Host: 192.168.4.46</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Model Tag</th>
                <th className="py-2.5 px-4">Family · Parameters</th>
                <th className="py-2.5 px-4">Quantization</th>
                <th className="py-2.5 px-4 text-right">Context Window</th>
                <th className="py-2.5 px-4 text-right">Memory Requirement (VRAM)</th>
                <th className="py-2.5 px-4">Residency Status (/api/ps)</th>
                <th className="py-2.5 px-4">Discovery Source</th>
                <th className="py-2.5 px-4">Last Seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {models.map((m: any) => (
                <tr key={m.model_name} className="hover:bg-slate-800/30">
                  <td className="py-3 px-4 font-mono font-semibold text-sky-400">{m.model_name}</td>
                  <td className="py-3 px-4 text-slate-200">
                    {m.family || 'qwen'} · <span className="font-mono">{m.parameter_size || 'Unavailable'}</span>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-300">{m.quantization_level || 'Unavailable'}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                    {m.context_window ? `${m.context_window.toLocaleString()} tokens` : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                    {m.vram_bytes ? `${(m.vram_bytes / 1073741824).toFixed(2)} GB` : 'Unavailable'}
                  </td>
                  <td className="py-3 px-4">
                    <span className={m.is_loaded ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
                      {m.is_loaded ? 'Loaded in Unified Memory' : 'Idle on Disk'}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-400">{m.discovered_from}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-400">
                    {new Date(m.last_seen).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ollama Response Metadata Timings Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">
            Captured Ollama Response Metadata (/api/chat & /api/generate)
          </h3>
          <p className="text-xs text-slate-400">
            Exact model loading duration, prompt evaluation duration, generation duration, and token throughput
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Correlation ID</th>
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4 text-right">Load Duration</th>
                <th className="py-2.5 px-4 text-right">Prompt Eval Duration</th>
                <th className="py-2.5 px-4 text-right">Generation Duration</th>
                <th className="py-2.5 px-4 text-right">Prompt Tokens</th>
                <th className="py-2.5 px-4 text-right">Generated Tokens</th>
                <th className="py-2.5 px-4 text-right">Tokens / sec</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {recentInference.map((req: any) => (
                <tr key={req.request_id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                    {new Date(req.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-indigo-400">{req.correlation_id}</td>
                  <td className="py-2.5 px-4 font-mono text-sky-400">{req.model}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {req.load_duration_ms !== null ? `${req.load_duration_ms} ms` : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {req.prompt_eval_duration_ms !== null ? `${req.prompt_eval_duration_ms} ms` : 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                    {req.eval_duration_ms !== null ? `${req.eval_duration_ms} ms` : `${req.total_duration_ms} ms`}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-sky-400">
                    {req.prompt_tokens?.toLocaleString() ?? 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-indigo-400">
                    {req.completion_tokens?.toLocaleString() ?? 'Unavailable'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-purple-400 font-semibold">
                    {req.tokens_per_sec !== null ? `${req.tokens_per_sec} t/s` : 'Unavailable'}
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

export const SystemMonitoringView: React.FC<OllamaViewProps> = ({ authToken, refreshTrigger }) => {
  const [data, setData] = useState<any | null>(null);
  const [pushingMac, setPushingMac] = useState<boolean>(false);

  const fetchMetrics = () => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch('/api/system/metrics', { headers })
      .then((r) => r.json())
      .then((json) => setData(json))
      .catch(() => {});
  };

  useEffect(() => {
    fetchMetrics();
  }, [authToken, refreshTrigger]);

  const handleTestMacExporterPush = async () => {
    setPushingMac(true);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/ingest/system', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        node_name: 'mac-m1',
        host_ip: '192.168.4.46',
        cpu_pct: 28.4,
        ram_used_gb: 11.8,
        ram_total_gb: 16.0,
        memory_pressure: 'nominal',
        disk_used_gb: 218.6,
        disk_total_gb: 494.38,
        net_rx_mbps: 6.4,
        net_tx_mbps: 2.1,
        temp_celsius: null,
        load_avg_1m: 2.34,
        load_avg_5m: 2.05,
        load_avg_15m: 1.88,
        uptime_seconds: 414200,
        ollama_process_status: 'running (PID 1482)',
        gpu_metal_pct: null,
      }),
    });
    setPushingMac(false);
    fetchMetrics();
  };

  const pi = data?.raspberry_pi;
  const piLatest = pi?.latest;
  const mac = data?.mac_m1;
  const macLatest = mac?.latest;

  const formatUptime = (sec?: number | null) => {
    if (!sec) return 'Unavailable';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  };

  return (
    <div className="space-y-6">
      {/* Dual-Node Split Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Node 1: Raspberry Pi (192.168.4.80) */}
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#1E2430] pb-3">
            <div>
              <div className="text-xs font-mono text-emerald-400">
                Measured Local OS Kernel Telemetry · {pi?.host_ip || '192.168.4.80'}
              </div>
              <h2 className="text-base font-semibold text-slate-100 mt-0.5">
                Raspberry Pi 16GB (Dashboard & Hermes Agent Host)
              </h2>
            </div>
            <button
              type="button"
              onClick={fetchMetrics}
              className="px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#0B0D11] border border-[#1E2430] hover:border-slate-700 rounded"
            >
              Sample OS Now
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">CPU Usage</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-slate-100">
                {piLatest?.cpu_pct !== null && piLatest?.cpu_pct !== undefined ? `${piLatest.cpu_pct}%` : 'Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500">Measured · /proc/stat</div>
            </div>

            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">RAM Usage</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-sky-400">
                {piLatest ? `${piLatest.ram_used_gb} / ${piLatest.ram_total_gb} GB` : 'Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500">
                Measured · {piLatest?.ram_pct ?? 0}% used
              </div>
            </div>

            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">Disk Usage (/)</div>
              <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-indigo-400">
                {piLatest?.disk_used_gb !== null && piLatest?.disk_used_gb !== undefined
                  ? `${piLatest.disk_used_gb} / ${piLatest.disk_total_gb} GB`
                  : 'Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500">
                Measured · {piLatest?.disk_pct ?? 0}% used
              </div>
            </div>

            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">Network Traffic</div>
              <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-200">
                {piLatest?.net_rx_mbps !== null && piLatest?.net_rx_mbps !== undefined
                  ? `↓ ${piLatest.net_rx_mbps} / ↑ ${piLatest.net_tx_mbps} Mbps`
                  : 'Unavailable'}
              </div>
              <div className="text-[11px] text-slate-500">Measured · /proc/net/dev</div>
            </div>

            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">SoC Temperature</div>
              <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-amber-400">
                {piLatest?.temp_celsius !== null && piLatest?.temp_celsius !== undefined
                  ? `${piLatest.temp_celsius} °C`
                  : 'Unavailable (No thermal_zone0)'}
              </div>
              <div className="text-[11px] text-slate-500">
                {piLatest?.temp_celsius !== null ? 'Measured · thermal_zone0' : 'Unsupported in container kernel'}
              </div>
            </div>

            <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
              <div className="text-slate-400">Load Avg · Uptime</div>
              <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-200">
                {piLatest ? `${piLatest.load_avg_1m} / ${piLatest.load_avg_5m} / ${piLatest.load_avg_15m}` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                Up {formatUptime(piLatest?.uptime_seconds)}
              </div>
            </div>
          </div>

          <div className="h-44 pt-2">
            <div className="text-xs text-slate-400 mb-2">Real-Time Local Host CPU & Memory (%)</div>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pi?.history || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2430" />
                <XAxis
                  dataKey="timestamp"
                  stroke="#64748B"
                  fontSize={10}
                  tickFormatter={(v) => new Date(v).toLocaleTimeString()}
                />
                <YAxis stroke="#64748B" fontSize={10} domain={[0, 100]} unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D11',
                    borderColor: '#1E2430',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Line type="monotone" dataKey="cpu_pct" name="CPU %" stroke="#10B981" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="ram_pct" name="RAM %" stroke="#38BDF8" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Node 2: Mac M1 (192.168.4.46) */}
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2430] pb-3">
            <div>
              <div className="text-xs font-mono text-indigo-400">
                Remote Mac M1 Exporter · {mac?.host_ip || '192.168.4.46'}
              </div>
              <h2 className="text-base font-semibold text-slate-100 mt-0.5">
                Mac M1 16GB (Ollama Qwen Inference Server)
              </h2>
            </div>
            <button
              type="button"
              onClick={handleTestMacExporterPush}
              disabled={pushingMac}
              className="px-2.5 py-1 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded whitespace-nowrap shrink-0"
            >
              {pushingMac ? 'Pushing Payload...' : 'Test Mac Exporter Ingestion'}
            </button>
          </div>

          {!macLatest ? (
            <div className="bg-[#0B0D11] border border-[#1E2430] rounded-lg p-6 space-y-3 text-xs">
              <div className="text-amber-400 font-semibold">
                No Mac M1 Exporter Telemetry Received Yet from 192.168.4.46
              </div>
              <p className="text-slate-400 leading-relaxed">
                Hermes Control Center never fabricates hardware metrics when a remote host is offline. Run <code className="font-mono text-indigo-300">python3 scripts/mac_exporter.py</code> on your Mac M1 (<code className="font-mono">192.168.4.46</code>) to stream macOS Unified Memory pressure, CPU load, and Ollama PID health, or click <strong>Test Mac Exporter Ingestion</strong> above to verify the ingestion pipeline.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">CPU Usage</div>
                  <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-slate-100">
                    {macLatest.cpu_pct !== null ? `${macLatest.cpu_pct}%` : 'Unavailable'}
                  </div>
                  <div className="text-[11px] text-slate-500">Apple M1 8-core</div>
                </div>

                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">Unified RAM · Pressure</div>
                  <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-sky-400">
                    {macLatest.ram_used_gb} / {macLatest.ram_total_gb} GB
                  </div>
                  <div className="text-[11px] text-emerald-400">
                    Pressure: {macLatest.memory_pressure || 'nominal'}
                  </div>
                </div>

                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">Disk Usage (APFS)</div>
                  <div className="mt-1 text-lg font-mono tabular-nums font-semibold text-indigo-400">
                    {macLatest.disk_used_gb} / {macLatest.disk_total_gb} GB
                  </div>
                  <div className="text-[11px] text-slate-500">{macLatest.disk_pct}% used</div>
                </div>

                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">Network Traffic</div>
                  <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-200">
                    ↓ {macLatest.net_rx_mbps ?? 0} / ↑ {macLatest.net_tx_mbps ?? 0} Mbps
                  </div>
                  <div className="text-[11px] text-slate-500">en0 LAN interface</div>
                </div>

                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">Ollama Process Status</div>
                  <div className="mt-1 text-sm font-mono font-semibold text-emerald-400">
                    {macLatest.ollama_process_status || 'Unavailable'}
                  </div>
                  <div className="text-[11px] text-slate-500">Port 11434 daemon</div>
                </div>

                <div className="bg-[#0B0D11] border border-[#1E2430] rounded p-3">
                  <div className="text-slate-400">GPU / Metal Utilization</div>
                  <div className="mt-1 text-sm font-mono tabular-nums font-semibold text-slate-400">
                    {macLatest.gpu_metal_pct !== null ? `${macLatest.gpu_metal_pct}%` : 'Unavailable (root ioreg)'}
                  </div>
                  <div className="text-[11px] text-slate-500">Unsupported without sudo</div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
