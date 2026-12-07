import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  Cpu,
  Database,
  GitBranch,
  Layers,
  LayoutDashboard,
  Radio,
  Server,
  Settings,
  Wrench,
  FolderKanban,
  Menu,
  X,
} from 'lucide-react';
import type { NavTab, TimeRangeKey, OverviewResponse, AgentEventItem } from './types/telemetry';
import { OverviewView } from './components/OverviewView';
import { LiveActivityView } from './components/LiveActivityView';
import { LLMMonitoringView } from './components/LLMMonitoringView';
import { TokenAnalyticsView } from './components/TokenAnalyticsView';
import { ToolMonitoringView } from './components/ToolMonitoringView';
import { SessionExplorerView } from './components/SessionExplorerView';
import { OllamaMonitoringView, SystemMonitoringView } from './components/OllamaSystemView';
import { ProjectsView } from './components/ProjectsView';
import { DistributedTracingView, ConfigurationView } from './components/TracingConfigView';

const NAV_ITEMS: { key: NavTab; label: string; section: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'projects', label: 'Projects', section: 'Projects', icon: FolderKanban },
  { key: 'overview', label: 'Overview', section: 'Core Telemetry', icon: LayoutDashboard },
  { key: 'live-activity', label: 'Live Activity', section: 'Core Telemetry', icon: Radio },
  { key: 'llm-monitoring', label: 'LLM Analytics', section: 'Inference & Tokens', icon: Cpu },
  { key: 'token-analytics', label: 'Token Accounting', section: 'Inference & Tokens', icon: Database },
  { key: 'tool-monitoring', label: 'Tool Observability', section: 'Agent Execution', icon: Wrench },
  { key: 'sessions', label: 'Session Explorer', section: 'Agent Execution', icon: Layers },
  { key: 'distributed-tracing', label: 'Distributed Tracing', section: 'Agent Execution', icon: GitBranch },
  { key: 'ollama-monitor', label: 'Ollama (Mac M1)', section: 'Infrastructure', icon: Server },
  { key: 'system-monitoring', label: 'System Telemetry', section: 'Infrastructure', icon: Activity },
  { key: 'configuration', label: 'Configuration', section: 'Platform', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('projects');
  const [contextId, setContextId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  // Time Range Filter State
  const [timeRange, setTimeRange] = useState<TimeRangeKey>('24h');
  const [customStart, setCustomStart] = useState<string>('2026-11-20T12:00');
  const [customEnd, setCustomEnd] = useState<string>('2026-11-21T23:59');

  // Auth State (held strictly in React memory per SecureCoder guidelines)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    configured: boolean;
    envConfigured: boolean;
    requireLock: boolean;
    authenticated: boolean;
  }>({
    configured: false,
    envConfigured: false,
    requireLock: false,
    authenticated: true,
  });
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);

  // Telemetry State
  const [overviewData, setOverviewData] = useState<OverviewResponse | null>(null);
  const [events, setEvents] = useState<AgentEventItem[]>([]);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(true);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [refreshTrigger, setRefreshTrigger] = useState<number>(0);

  // Live Ingestion Modal State
  const [ingestModalOpen, setIngestModalOpen] = useState<boolean>(false);
  const [ingestForm, setIngestForm] = useState({
    session_id: 'hrm-sess-8841a',
    correlation_id: `corr-live-${Math.floor(Date.now() % 10000)}`,
    agent_name: 'hermes-core',
    model: 'qwen3.5:9b',
    event_type: 'LLM request',
    tool_name: 'shell.exec',
    tool_category: 'Shell',
    prompt_tokens: 2048,
    completion_tokens: 512,
    reasoning_tokens: 160,
    cached_tokens: 1024,
    duration_ms: 1850,
    provenance: 'measured',
    source: 'ollama',
    status: 'ok',
    cmd_arg: 'vcgencmd measure_temp && docker ps --format "{{.Names}}"',
  });

  const fetchAuthStatus = useCallback(
    async (tokenOverride?: string | null) => {
      const tok = tokenOverride !== undefined ? tokenOverride : authToken;
      const headers: Record<string, string> = {};
      if (tok) headers.Authorization = `Bearer ${tok}`;
      try {
        const res = await fetch('/api/auth/status', { headers });
        const json = await res.json();
        setAuthStatus(json);
      } catch {
        // Ignore transient network errors
      }
    },
    [authToken]
  );

  const fetchTelemetry = useCallback(async () => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    const query =
      timeRange === 'custom'
        ? `range=custom&start=${encodeURIComponent(customStart)}&end=${encodeURIComponent(customEnd)}`
        : `range=${encodeURIComponent(timeRange)}`;

    try {
      const [ovRes, evRes] = await Promise.all([
        fetch(`/api/overview?${query}`, { headers }),
        fetch('/api/events', { headers }),
      ]);
      if (ovRes.ok) {
        const ovJson = await ovRes.json();
        setOverviewData(ovJson);
      }
      if (evRes.ok) {
        const evJson = await evRes.json();
        setEvents(evJson.events || []);
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [authToken, timeRange, customStart, customEnd]);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (authStatus.authenticated) {
      fetchTelemetry();
    }
  }, [authStatus.authenticated, fetchTelemetry, refreshTrigger]);

  // Connect to Live WebSocket Telemetry Bus (/ws)
  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);
        ws.onopen = () => setWsConnected(true);
        ws.onclose = () => {
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 4000);
        };
        ws.onerror = () => {
          setWsConnected(false);
        };
        ws.onmessage = (msg) => {
          try {
            const parsed = JSON.parse(msg.data);
            if (parsed.type === 'agent_event' && parsed.data) {
              setEvents((prev) => [parsed.data, ...prev.filter((e) => e.event_id !== parsed.data.event_id)]);
              setRefreshTrigger((n) => n + 1);
            } else if (parsed.type === 'otlp_traces_ingested' || parsed.type === 'projects_updated') {
              setRefreshTrigger((n) => n + 1);
            }
          } catch {
            // ignore malformed frame
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  const handleNavigate = (tab: NavTab, ctxId?: string) => {
    setActiveTab(tab);
    if (ctxId) setContextId(ctxId);
    setMobileNavOpen(false);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: loginPassword }),
    });
    const json = await res.json();
    if (res.ok && json.token) {
      setAuthToken(json.token);
      setLoginPassword('');
      fetchAuthStatus(json.token);
    } else {
      setLoginError(json.error || 'Authentication failed');
    }
  };

  const handleIngestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    await fetch('/api/ingest/hermes', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        session_id: ingestForm.session_id,
        correlation_id: ingestForm.correlation_id,
        agent_name: ingestForm.agent_name,
        model: ingestForm.model,
        event_type: ingestForm.event_type,
        tool_name: ingestForm.tool_name || null,
        tool_category: ingestForm.tool_category,
        prompt_tokens: Number(ingestForm.prompt_tokens),
        completion_tokens: Number(ingestForm.completion_tokens),
        reasoning_tokens: Number(ingestForm.reasoning_tokens) || null,
        cached_tokens: Number(ingestForm.cached_tokens) || null,
        duration_ms: Number(ingestForm.duration_ms),
        provenance: ingestForm.provenance,
        source: ingestForm.source,
        status: ingestForm.status,
        payload: {
          cmd: ingestForm.cmd_arg,
          host: '192.168.4.80',
        },
      }),
    });

    setIngestModalOpen(false);
    setIngestForm((f) => ({
      ...f,
      correlation_id: `corr-live-${Math.floor(Date.now() % 10000)}`,
    }));
    setRefreshTrigger((n) => n + 1);
  };

  // Render Login Screen if Strict Login Lock is enabled and user is not authenticated
  if (authStatus.requireLock && !authStatus.authenticated) {
    return (
      <div className="min-h-screen bg-[#0B0D11] text-slate-100 flex items-center justify-center p-4">
        <form
          onSubmit={handleLoginSubmit}
          className="w-full max-w-md bg-[#11151C] border border-[#1E2430] rounded-lg p-6 space-y-4"
        >
          <div>
            <div className="text-xs font-mono text-indigo-400">Hermes Control Center · 192.168.4.80:3000</div>
            <h1 className="text-lg font-semibold text-slate-100 mt-1">Sign In to Observability Console</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Enter your local administrator password to access Hermes Agent and Mac M1 Ollama telemetry.
            </p>
          </div>
          {loginError && (
            <div className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded p-2.5">
              {loginError}
            </div>
          )}
          <div>
            <label htmlFor="login-pass" className="block text-xs text-slate-300 mb-1">
              Administrator Password
            </label>
            <input
              id="login-pass"
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-3 py-2 text-xs text-slate-100"
              required
            />
          </div>
          <button
            type="submit"
            className="w-full py-2 px-4 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded transition-colors"
          >
            Unlock Control Center
          </button>
        </form>
      </div>
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.key === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#0B0D11] text-slate-100 flex">
      {/* Sidebar Navigation (248px Desktop Width) */}
      <aside
        aria-label="Sidebar Navigation"
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-[#0E1117] border-r border-[#1E2430] flex flex-col transition-transform md:static md:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-[#1E2430]">
          <button
            type="button"
            onClick={() => handleNavigate('overview')}
            className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Hermes Control Center
          </button>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
            className="md:hidden text-slate-400 hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" aria-label="Observability Sections">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavigate(item.key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-indigo-600/15 text-indigo-300 border border-indigo-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Infrastructure Topology Summary */}
        <div className="p-3.5 border-t border-[#1E2430] text-[11px] text-slate-400 space-y-1.5 font-mono">
          <div className="flex items-center justify-between">
            <span>Pi Dashboard</span>
            <span className="text-emerald-400">192.168.4.80</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Mac M1 Ollama</span>
            <span className="text-sky-400">192.168.4.46</span>
          </div>
          <div className="flex items-center justify-between">
            <span>WebSocket Bus</span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
              {wsConnected ? 'Connected' : 'Standby'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Workspace Container */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Trail on Left, Primary Action on Right */}
        <header className="h-14 px-6 border-b border-[#1E2430] bg-[#0E1117] flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden text-slate-400 hover:text-slate-200"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
              <span className="text-slate-500">192.168.4.80</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-400">{currentNav.section}</span>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-slate-100">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIngestModalOpen(true)}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Record Live Event
            </button>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              data={overviewData}
              loading={loadingOverview}
              timeRange={timeRange}
              customStart={customStart}
              customEnd={customEnd}
              onTimeRangeChange={setTimeRange}
              onCustomDateChange={(s, e) => {
                setCustomStart(s);
                setCustomEnd(e);
              }}
              onNavigate={handleNavigate}
              onOpenIngestModal={() => setIngestModalOpen(true)}
            />
          )}

          {activeTab === 'projects' && (
            <ProjectsView authToken={authToken} refreshTrigger={refreshTrigger} />
          )}

          {activeTab === 'live-activity' && (
            <LiveActivityView
              events={events}
              wsConnected={wsConnected}
              onNavigate={handleNavigate}
              onOpenIngestModal={() => setIngestModalOpen(true)}
              onRefresh={() => setRefreshTrigger((n) => n + 1)}
            />
          )}

          {activeTab === 'llm-monitoring' && (
            <LLMMonitoringView authToken={authToken} refreshTrigger={refreshTrigger} />
          )}

          {activeTab === 'token-analytics' && (
            <TokenAnalyticsView
              authToken={authToken}
              refreshTrigger={refreshTrigger}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'tool-monitoring' && (
            <ToolMonitoringView
              authToken={authToken}
              refreshTrigger={refreshTrigger}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'sessions' && (
            <SessionExplorerView
              authToken={authToken}
              refreshTrigger={refreshTrigger}
              initialSessionId={contextId}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'ollama-monitor' && (
            <OllamaMonitoringView authToken={authToken} refreshTrigger={refreshTrigger} />
          )}

          {activeTab === 'system-monitoring' && (
            <SystemMonitoringView authToken={authToken} refreshTrigger={refreshTrigger} />
          )}

          {activeTab === 'distributed-tracing' && (
            <DistributedTracingView
              authToken={authToken}
              refreshTrigger={refreshTrigger}
              initialTraceId={contextId}
            />
          )}

          {activeTab === 'configuration' && (
            <ConfigurationView
              authToken={authToken}
              authStatus={authStatus}
              onAuthUpdated={(tok) => {
                setAuthToken(tok);
                fetchAuthStatus(tok);
              }}
            />
          )}
        </main>
      </div>

      {/* Live Telemetry Adapter Ingestion Modal */}
      {ingestModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ingest-modal-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleIngestSubmit}
            className="w-full max-w-lg bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#1E2430] pb-3">
              <div>
                <h2 id="ingest-modal-title" className="text-sm font-semibold text-slate-100">
                  Ingest Correlated Hermes / Ollama Telemetry Record
                </h2>
                <p className="text-xs text-slate-400">
                  Writes directly to SQLite WAL (<code className="font-mono">POST /api/ingest/hermes</code>) and broadcasts via WebSocket (<code className="font-mono">/ws</code>).
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setIngestModalOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="ing-corr" className="block text-slate-400 mb-1">
                  Correlation ID (Deduplication Key)
                </label>
                <input
                  id="ing-corr"
                  type="text"
                  value={ingestForm.correlation_id}
                  onChange={(e) => setIngestForm({ ...ingestForm, correlation_id: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
                  required
                />
              </div>
              <div>
                <label htmlFor="ing-sess" className="block text-slate-400 mb-1">
                  Session ID
                </label>
                <input
                  id="ing-sess"
                  type="text"
                  value={ingestForm.session_id}
                  onChange={(e) => setIngestForm({ ...ingestForm, session_id: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
                  required
                />
              </div>

              <div>
                <label htmlFor="ing-model" className="block text-slate-400 mb-1">
                  Ollama Model
                </label>
                <select
                  id="ing-model"
                  value={ingestForm.model}
                  onChange={(e) => setIngestForm({ ...ingestForm, model: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
                >
                  <option value="qwen3.5:9b">qwen3.5:9b</option>
                  <option value="qwen3-4b-64k">qwen3-4b-64k</option>
                  <option value="qwen2.5-3b-64k-agent">qwen2.5-3b-64k-agent</option>
                </select>
              </div>

              <div>
                <label htmlFor="ing-type" className="block text-slate-400 mb-1">
                  Event Category
                </label>
                <select
                  id="ing-type"
                  value={ingestForm.event_type}
                  onChange={(e) => setIngestForm({ ...ingestForm, event_type: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 text-slate-200"
                >
                  <option value="LLM request">LLM request</option>
                  <option value="Tool completed">Tool completed</option>
                  <option value="User message">User message</option>
                  <option value="Assistant response">Assistant response</option>
                  <option value="Sub-agent completed">Sub-agent completed</option>
                  <option value="Error">Error</option>
                  <option value="Retry">Retry</option>
                </select>
              </div>

              <div>
                <label htmlFor="ing-ptok" className="block text-slate-400 mb-1">
                  Prompt Input Tokens
                </label>
                <input
                  id="ing-ptok"
                  type="number"
                  value={ingestForm.prompt_tokens}
                  onChange={(e) => setIngestForm({ ...ingestForm, prompt_tokens: Number(e.target.value) })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
                />
              </div>

              <div>
                <label htmlFor="ing-ctok" className="block text-slate-400 mb-1">
                  Completion Output Tokens
                </label>
                <input
                  id="ing-ctok"
                  type="number"
                  value={ingestForm.completion_tokens}
                  onChange={(e) => setIngestForm({ ...ingestForm, completion_tokens: Number(e.target.value) })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
                />
              </div>

              <div>
                <label htmlFor="ing-prov" className="block text-slate-400 mb-1">
                  Metric Provenance
                </label>
                <select
                  id="ing-prov"
                  value={ingestForm.provenance}
                  onChange={(e) => setIngestForm({ ...ingestForm, provenance: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 text-slate-200"
                >
                  <option value="measured">measured (Ollama response metadata)</option>
                  <option value="estimated">estimated (Hermes tokenizer estimate)</option>
                </select>
              </div>

              <div>
                <label htmlFor="ing-src" className="block text-slate-400 mb-1">
                  Telemetry Adapter Source
                </label>
                <select
                  id="ing-src"
                  value={ingestForm.source}
                  onChange={(e) => setIngestForm({ ...ingestForm, source: e.target.value })}
                  className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 text-slate-200"
                >
                  <option value="ollama">ollama (192.168.4.46:11434)</option>
                  <option value="hermes">hermes (192.168.4.80 log adapter)</option>
                </select>
              </div>
            </div>

            <div className="text-xs">
              <label htmlFor="ing-cmd" className="block text-slate-400 mb-1">
                Tool Payload / Command (Secrets like sk-... or Bearer ... are auto-redacted)
              </label>
              <input
                id="ing-cmd"
                type="text"
                value={ingestForm.cmd_arg}
                onChange={(e) => setIngestForm({ ...ingestForm, cmd_arg: e.target.value })}
                className="w-full bg-[#0B0D11] border border-[#1E2430] rounded px-2.5 py-1.5 font-mono text-slate-200"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2430]">
              <button
                type="button"
                onClick={() => setIngestModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-300 hover:text-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded transition-colors"
              >
                Write to SQLite & Broadcast
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
