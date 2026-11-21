import React, { useEffect, useState } from 'react';
import type { TraceSummaryItem } from '../types/telemetry';

interface TracingViewProps {
  authToken: string | null;
  refreshTrigger: number;
  initialTraceId?: string | null;
}

const KIND_COLORS: Record<string, string> = {
  user_request: 'bg-sky-500',
  hermes_agent: 'bg-indigo-500',
  llm_request: 'bg-purple-500',
  tool_execution: 'bg-emerald-500',
  sub_agent: 'bg-amber-500',
  llm_response: 'bg-violet-400',
  final_response: 'bg-teal-400',
};

export const DistributedTracingView: React.FC<TracingViewProps> = ({
  authToken,
  refreshTrigger,
  initialTraceId,
}) => {
  const [traces, setTraces] = useState<TraceSummaryItem[]>([]);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(initialTraceId || null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [sendingOtlp, setSendingOtlp] = useState<boolean>(false);

  const loadTraces = () => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch('/api/traces', { headers })
      .then((r) => r.json())
      .then((json) => {
        const list = json.traces || [];
        setTraces(list);
        if (initialTraceId && list.some((t: any) => t.trace_id === initialTraceId)) {
          setSelectedTraceId(initialTraceId);
        } else if (!selectedTraceId && list.length > 0) {
          setSelectedTraceId(list[0].trace_id);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadTraces();
  }, [authToken, refreshTrigger, initialTraceId]);

  const activeTrace = traces.find((t) => t.trace_id === selectedTraceId) || traces[0] || null;
  const activeSpan =
    activeTrace?.waterfall.find((s) => s.span_id === selectedSpanId) ||
    activeTrace?.waterfall[0] ||
    null;

  const handleIngestSampleOtlpTrace = async () => {
    setSendingOtlp(true);
    const now = Date.now();
    const traceId = `trace-otlp-${Math.floor(now % 10000)}`;
    const spans = [
      {
        span_id: `${traceId}-root`,
        trace_id: traceId,
        parent_span_id: null,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'User Request: Verify Mac M1 Qwen 64k Context Latency',
        kind: 'user_request',
        service_name: 'hermes-gateway',
        start_time_ms: now - 4200,
        end_time_ms: now,
        status: 'ok',
        attributes: { 'otlp.protocol': 'http/json', 'hermes.host': '192.168.4.80' },
      },
      {
        span_id: `${traceId}-agent`,
        trace_id: traceId,
        parent_span_id: `${traceId}-root`,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'Hermes Agent Loop (hermes-core)',
        kind: 'hermes_agent',
        service_name: 'hermes-agent',
        start_time_ms: now - 4150,
        end_time_ms: now - 50,
        status: 'ok',
        attributes: { 'agent.step_count': 2 },
      },
      {
        span_id: `${traceId}-llm`,
        trace_id: traceId,
        parent_span_id: `${traceId}-agent`,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'Ollama POST /api/chat (qwen3.5:9b)',
        kind: 'llm_request',
        service_name: 'ollama-mac-m1',
        start_time_ms: now - 4100,
        end_time_ms: now - 1100,
        status: 'ok',
        attributes: { 'gen_ai.request.model': 'qwen3.5:9b', 'ollama.endpoint': '192.168.4.46:11434' },
      },
      {
        span_id: `${traceId}-tool`,
        trace_id: traceId,
        parent_span_id: `${traceId}-agent`,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'Tool Execution: shell.exec (uname -a)',
        kind: 'tool_execution',
        service_name: 'hermes-tools',
        start_time_ms: now - 1080,
        end_time_ms: now - 420,
        status: 'ok',
        attributes: { 'tool.name': 'shell.exec', 'tool.exit_code': 0 },
      },
      {
        span_id: `${traceId}-resp`,
        trace_id: traceId,
        parent_span_id: `${traceId}-agent`,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'LLM Response Synthesis',
        kind: 'llm_response',
        service_name: 'ollama-mac-m1',
        start_time_ms: now - 400,
        end_time_ms: now - 90,
        status: 'ok',
        attributes: { 'tokens_per_sec': 52.4 },
      },
      {
        span_id: `${traceId}-final`,
        trace_id: traceId,
        parent_span_id: `${traceId}-root`,
        session_id: 'hrm-sess-8841a',
        correlation_id: `corr-otlp-${now}`,
        name: 'Final Response Dispatch',
        kind: 'final_response',
        service_name: 'hermes-gateway',
        start_time_ms: now - 80,
        end_time_ms: now,
        status: 'ok',
        attributes: { 'http.status_code': 200 },
      },
    ];

    await fetch('/v1/traces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spans }),
    });
    setSendingOtlp(false);
    setSelectedTraceId(traceId);
    loadTraces();
  };

  return (
    <div className="space-y-6">
      {/* Header & OTLP Endpoint Info */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            OpenTelemetry Distributed Tracing & Execution Waterfall
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Visualizes causal hierarchy: User request → Hermes agent → LLM request → Tool execution → LLM response → Final response. OTLP receiver active at <code className="font-mono text-indigo-300">POST /v1/traces</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={handleIngestSampleOtlpTrace}
          disabled={sendingOtlp}
          className="px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {sendingOtlp ? 'Sending OTLP Spans...' : 'Send Live OTLP /v1/traces Payload'}
        </button>
      </div>

      {/* Trace Selector Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {traces.map((tr) => {
          const isSelected = tr.trace_id === activeTrace?.trace_id;
          return (
            <button
              key={tr.trace_id}
              type="button"
              onClick={() => {
                setSelectedTraceId(tr.trace_id);
                setSelectedSpanId(null);
              }}
              className={`text-left p-3.5 rounded-lg border transition-colors ${
                isSelected
                  ? 'bg-indigo-950/35 border-indigo-500/60'
                  : 'bg-[#11151C] border-[#1E2430] hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-indigo-400 font-semibold">{tr.trace_id}</span>
                <span className={tr.status === 'error' ? 'text-rose-400' : 'text-emerald-400'}>
                  {tr.status} · {(tr.duration_ms / 1000).toFixed(2)}s
                </span>
              </div>
              <div className="mt-1 text-xs font-medium text-slate-100 truncate">{tr.root_name}</div>
              <div className="mt-1 text-[11px] text-slate-400 font-mono">
                Session {tr.session_id} · {tr.span_count} spans
              </div>
            </button>
          );
        })}
      </div>

      {/* Interactive Trace Waterfall View */}
      {activeTrace && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E2430] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Trace Waterfall: {activeTrace.root_name}
              </h3>
              <div className="text-xs text-slate-400 font-mono">
                Trace ID: {activeTrace.trace_id} · Total Duration: {activeTrace.duration_ms.toLocaleString()} ms · {activeTrace.span_count} Spans
              </div>
            </div>

            {activeTrace.missing_instrumentation.length > 0 ? (
              <div className="text-xs text-amber-400 font-mono">
                Uninstrumented Hooks: {activeTrace.missing_instrumentation.join(', ')}
              </div>
            ) : (
              <div className="text-xs text-emerald-400 font-mono">
                Full 6-Stage Causal Instrumentation Verified
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#1E2430]">
            {/* Waterfall Timeline Bars */}
            <div className="lg:col-span-2 p-4 space-y-2">
              {activeTrace.waterfall.map((sp) => {
                const isSelected = activeSpan?.span_id === sp.span_id;
                const barColor = sp.status === 'error' ? 'bg-rose-500' : KIND_COLORS[sp.kind] || 'bg-indigo-500';
                return (
                  <button
                    key={sp.span_id}
                    type="button"
                    onClick={() => setSelectedSpanId(sp.span_id)}
                    className={`w-full text-left p-2 rounded border transition-colors ${
                      isSelected
                        ? 'bg-slate-800/70 border-indigo-500/50'
                        : 'bg-[#0B0D11]/60 border-[#1E2430] hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <div
                        className="flex items-center gap-2 truncate"
                        style={{ paddingLeft: `${sp.depth * 16}px` }}
                      >
                        <span className="font-mono text-[11px] text-slate-400">[{sp.service_name}]</span>
                        <span className="font-medium text-slate-100 truncate">{sp.name}</span>
                      </div>
                      <span className="font-mono tabular-nums text-xs text-slate-300 shrink-0 ml-2">
                        +{sp.offset_ms}ms · {sp.duration_ms}ms
                      </span>
                    </div>

                    {/* Relative Timing Bar */}
                    <div className="w-full h-2.5 bg-[#11151C] rounded-sm overflow-hidden relative">
                      <div
                        className={`h-full rounded-sm ${barColor}`}
                        style={{
                          marginLeft: `${sp.offset_pct}%`,
                          width: `${Math.max(1.5, sp.width_pct)}%`,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Span Details & Redacted Attributes Inspector */}
            <div className="p-4 bg-[#0B0D11]/40 space-y-4">
              {activeSpan ? (
                <>
                  <div>
                    <div className="text-xs text-slate-400">Selected Span</div>
                    <div className="text-sm font-semibold text-slate-100 mt-0.5">{activeSpan.name}</div>
                    <div className="text-xs font-mono text-indigo-400 mt-0.5">
                      Span ID: {activeSpan.span_id}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="bg-[#11151C] border border-[#1E2430] rounded p-2">
                      <div className="text-[11px] text-slate-500">Service</div>
                      <div className="text-slate-200">{activeSpan.service_name}</div>
                    </div>
                    <div className="bg-[#11151C] border border-[#1E2430] rounded p-2">
                      <div className="text-[11px] text-slate-500">Span Kind</div>
                      <div className="text-slate-200">{activeSpan.kind}</div>
                    </div>
                    <div className="bg-[#11151C] border border-[#1E2430] rounded p-2">
                      <div className="text-[11px] text-slate-500">Duration</div>
                      <div className="text-slate-200">{activeSpan.duration_ms} ms</div>
                    </div>
                    <div className="bg-[#11151C] border border-[#1E2430] rounded p-2">
                      <div className="text-[11px] text-slate-500">Status</div>
                      <div className={activeSpan.status === 'error' ? 'text-rose-400' : 'text-emerald-400'}>
                        {activeSpan.status}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-slate-300 mb-1.5">
                      OpenTelemetry Span Attributes
                    </div>
                    <pre className="bg-[#11151C] border border-[#1E2430] rounded p-3 text-xs font-mono text-slate-300 overflow-x-auto">
                      {JSON.stringify(activeSpan.attributes, null, 2)}
                    </pre>
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-500">Select a span bar to inspect its attributes.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface ConfigViewProps {
  authToken: string | null;
  authStatus: { configured: boolean; envConfigured: boolean; requireLock: boolean };
  onAuthUpdated: (token: string | null) => void;
}

export const ConfigurationView: React.FC<ConfigViewProps> = ({
  authToken,
  authStatus,
  onAuthUpdated,
}) => {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, { reachable: boolean; latency_ms: number; message: string }>>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [deployFiles, setDeployFiles] = useState<Record<string, string>>({});
  const [activeFileKey, setActiveFileKey] = useState<string>('docker-compose.yml');

  // Local auth claim form state
  const [claimPassword, setClaimPassword] = useState<string>('');
  const [claimEnforceLock, setClaimEnforceLock] = useState<boolean>(false);
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);

  useEffect(() => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    fetch('/api/config', { headers })
      .then((r) => r.json())
      .then((json) => {
        if (json.settings) setSettings(json.settings);
      });

    fetch('/api/deployment/files', { headers })
      .then((r) => r.json())
      .then((json) => {
        if (json.files) setDeployFiles(json.files);
      });
  }, [authToken]);

  const handleTestConnection = async (target: string, value: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const res = await fetch('/api/config/test-connection', {
      method: 'POST',
      headers,
      body: JSON.stringify({ target, value }),
    });
    const json = await res.json();
    setTestResults((prev) => ({
      ...prev,
      [target]: {
        reachable: Boolean(json.reachable),
        latency_ms: json.latency_ms ?? 0,
        message: json.message || json.error || 'Tested',
      },
    }));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const res = await fetch('/api/config', {
      method: 'PUT',
      headers,
      body: JSON.stringify(settings),
    });
    const json = await res.json();
    setSaving(false);
    if (res.ok) {
      setSettings(json.settings);
      setSaveMessage('Configuration saved to SQLite and data retention policy applied.');
    } else {
      setSaveMessage(json.error || 'Failed to save configuration.');
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthFeedback(null);
    const res = await fetch('/api/auth/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: claimPassword,
        enforceLock: claimEnforceLock,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      setAuthFeedback('Admin password hashed with scrypt and saved to SQLite.');
      setClaimPassword('');
      onAuthUpdated(json.token);
    } else {
      setAuthFeedback(json.error || 'Failed to claim admin account.');
    }
  };

  const handleToggleLock = async (nextLock: boolean) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/auth/toggle-lock', {
      method: 'POST',
      headers,
      body: JSON.stringify({ requireLock: nextLock }),
    });
    const json = await res.json();
    if (res.ok) {
      setAuthFeedback(`Strict login gate ${json.requireLock ? 'enabled' : 'disabled'}.`);
      onAuthUpdated(authToken);
    } else {
      setAuthFeedback(json.error || 'Could not toggle login lock.');
    }
  };

  const CONFIG_FIELDS: { key: string; label: string; target: string; desc: string }[] = [
    { key: 'hermes_log_dir', label: 'Hermes Log Directory', target: 'hermes_log_dir', desc: 'Local JSONL directory mounted on Raspberry Pi' },
    { key: 'hermes_session_dir', label: 'Hermes Session Directory', target: 'hermes_session_dir', desc: 'Session state persistence directory' },
    { key: 'hermes_gateway_url', label: 'Hermes Gateway Address', target: 'hermes_gateway_url', desc: 'Hermes Agent local HTTP API on Pi' },
    { key: 'ollama_url', label: 'Ollama URL (Mac M1)', target: 'ollama_url', desc: 'Remote Ollama REST API endpoint (192.168.4.46:11434)' },
    { key: 'raspberry_pi_host', label: 'Raspberry Pi Monitoring Host', target: 'raspberry_pi', desc: 'Primary dashboard & Hermes host (192.168.4.80)' },
    { key: 'mac_exporter_url', label: 'Mac M1 Monitoring Exporter', target: 'mac_exporter_url', desc: 'Mac M1 telemetry exporter URL' },
    { key: 'websocket_path', label: 'WebSocket Connection Path', target: 'websocket', desc: 'Live event bus endpoint (/ws)' },
    { key: 'otlp_endpoint', label: 'OpenTelemetry OTLP Endpoint', target: 'otlp_endpoint', desc: 'OTLP HTTP trace receiver' },
    { key: 'jaeger_endpoint', label: 'Jaeger UI / Collector Endpoint', target: 'jaeger_endpoint', desc: 'Optional Jaeger distributed tracing endpoint' },
    { key: 'prometheus_endpoint', label: 'Prometheus Endpoint', target: 'prometheus_endpoint', desc: 'Prometheus server scraping /metrics' },
  ];

  return (
    <div className="space-y-6">
      {/* Integration Endpoints & Connection Tester */}
      <form onSubmit={handleSaveSettings} className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E2430] pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Infrastructure & Observability Configuration
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Configure endpoints for Raspberry Pi (192.168.4.80) and Mac M1 (192.168.4.46). Credentials are never exposed to the browser.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {saving ? 'Saving...' : 'Save Configuration'}
          </button>
        </div>

        {saveMessage && (
          <div className="bg-[#0B0D11] border border-emerald-500/40 text-emerald-300 text-xs px-3.5 py-2.5 rounded">
            {saveMessage}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {CONFIG_FIELDS.map((field) => {
            const val = settings[field.key] || '';
            const result = testResults[field.target];
            return (
              <div key={field.key} className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor={`cfg-${field.key}`} className="text-xs font-semibold text-slate-200">
                    {field.label}
                  </label>
                  <button
                    type="button"
                    onClick={() => handleTestConnection(field.target, val)}
                    className="px-2.5 py-1 text-[11px] font-medium text-indigo-300 bg-[#11151C] border border-[#1E2430] hover:border-indigo-500/50 rounded transition-colors"
                  >
                    Test Connection
                  </button>
                </div>
                <div className="text-[11px] text-slate-500">{field.desc}</div>
                <input
                  id={`cfg-${field.key}`}
                  type="text"
                  value={val}
                  onChange={(e) => setSettings((s) => ({ ...s, [field.key]: e.target.value }))}
                  className="w-full bg-[#11151C] border border-[#1E2430] rounded px-3 py-1.5 text-xs font-mono text-slate-200"
                />
                {result && (
                  <div
                    className={`text-[11px] font-mono ${
                      result.reachable ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {result.reachable ? '✓ Verified' : '! Notice'} ({result.latency_ms}ms): {result.message}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Retention & Polling Intervals */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#1E2430]">
          <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3.5">
            <label htmlFor="cfg-retention" className="block text-xs font-semibold text-slate-200">
              SQLite Data Retention (Days)
            </label>
            <p className="text-[11px] text-slate-500 mb-2">
              Automatically prunes historical events and system metrics older than retention window
            </p>
            <input
              id="cfg-retention"
              type="number"
              min={1}
              max={365}
              value={settings.data_retention_days || '30'}
              onChange={(e) => setSettings((s) => ({ ...s, data_retention_days: e.target.value }))}
              className="w-full bg-[#11151C] border border-[#1E2430] rounded px-3 py-1.5 text-xs font-mono text-slate-200"
            />
          </div>

          <div className="bg-[#0B0D11] border border-[#1E2430] rounded-md p-3.5">
            <label htmlFor="cfg-refresh" className="block text-xs font-semibold text-slate-200">
              Telemetry Refresh & Poll Interval (Seconds)
            </label>
            <p className="text-[11px] text-slate-500 mb-2">
              Polling cadence for Ollama /api/ps and local Raspberry Pi OS counters
            </p>
            <input
              id="cfg-refresh"
              type="number"
              min={2}
              max={300}
              value={settings.refresh_interval_seconds || '10'}
              onChange={(e) => setSettings((s) => ({ ...s, refresh_interval_seconds: e.target.value }))}
              className="w-full bg-[#11151C] border border-[#1E2430] rounded px-3 py-1.5 text-xs font-mono text-slate-200"
            />
          </div>
        </div>
      </form>

      {/* Local Authentication & Security Hardening */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4">
        <div className="border-b border-[#1E2430] pb-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Local Network Authentication & Security Hardening
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Uses server-side <code className="font-mono">scrypt</code> password hashing, timing-safe verification, per-IP rate limiting, and in-memory Bearer session tokens.
          </p>
        </div>

        {authFeedback && (
          <div className="bg-[#0B0D11] border border-indigo-500/40 text-indigo-300 text-xs px-3.5 py-2 rounded">
            {authFeedback}
          </div>
        )}

        {!authStatus.configured ? (
          <form onSubmit={handleClaimAdmin} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="claim-pass" className="block text-xs text-slate-300 mb-1">
                First-Run Admin Password Setup (username: admin)
              </label>
              <input
                id="claim-pass"
                type="password"
                value={claimPassword}
                onChange={(e) => setClaimPassword(e.target.value)}
                placeholder="Enter admin password (min 6 chars)..."
                className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-3 py-1.5 text-xs text-slate-200"
              />
            </div>
            <div className="flex items-center gap-2 py-1.5">
              <input
                id="claim-lock"
                type="checkbox"
                checked={claimEnforceLock}
                onChange={(e) => setClaimEnforceLock(e.target.checked)}
                className="rounded border-slate-700 bg-[#0B0D11]"
              />
              <label htmlFor="claim-lock" className="text-xs text-slate-300">
                Require password login lock on LAN startup
              </label>
            </div>
            <div>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors"
              >
                Claim Admin Password
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="text-slate-300">
              Admin Credentials Status: <span className="text-emerald-400 font-semibold">Configured (scrypt hash stored)</span>
              <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
              Login Gate: <span className="font-mono">{authStatus.requireLock ? 'Enforced' : 'Unlocked for LAN'}</span>
            </div>
            <button
              type="button"
              onClick={() => handleToggleLock(!authStatus.requireLock)}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0D11] border border-[#1E2430] hover:border-slate-700 rounded"
            >
              {authStatus.requireLock ? 'Disable Strict Login Lock' : 'Enable Strict Login Lock'}
            </button>
          </div>
        )}
      </div>

      {/* Raspberry Pi ARM64 Deployment, FastAPI Backend & Scripts Inspector */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="p-4 border-b border-[#1E2430] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Raspberry Pi ARM64 Docker Compose, FastAPI Backend & Mac M1 Exporter Files
            </h3>
            <p className="text-xs text-slate-400">
              All deployment artifacts generated in the repository root for <code className="font-mono text-indigo-300">docker compose up -d --build</code> on 192.168.4.80
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 p-3 bg-[#0B0D11] border-b border-[#1E2430]">
          {Object.keys(deployFiles).map((fileKey) => (
            <button
              key={fileKey}
              type="button"
              onClick={() => setActiveFileKey(fileKey)}
              className={`px-2.5 py-1 text-xs font-mono rounded transition-colors ${
                activeFileKey === fileKey
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#11151C] text-slate-400 hover:text-slate-200 border border-[#1E2430]'
              }`}
            >
              {fileKey}
            </button>
          ))}
        </div>

        <div className="p-4 bg-[#0B0D11]">
          <pre className="text-xs font-mono text-slate-300 overflow-x-auto max-h-96 leading-relaxed">
            {deployFiles[activeFileKey] || 'Loading file...'}
          </pre>
        </div>
      </div>
    </div>
  );
};
