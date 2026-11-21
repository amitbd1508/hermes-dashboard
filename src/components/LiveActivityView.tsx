import React, { useState, useMemo } from 'react';
import type { AgentEventItem, NavTab } from '../types/telemetry';

interface LiveActivityViewProps {
  events: AgentEventItem[];
  wsConnected: boolean;
  onNavigate: (tab: NavTab, contextId?: string) => void;
  onOpenIngestModal: () => void;
  onRefresh: () => void;
}

const EVENT_CATEGORIES = [
  'all',
  'User message',
  'Assistant response',
  'LLM request',
  'Tool started',
  'Tool completed',
  'Sub-agent started',
  'Sub-agent completed',
  'Error',
  'Retry',
];

export const LiveActivityView: React.FC<LiveActivityViewProps> = ({
  events,
  wsConnected,
  onNavigate,
  onOpenIngestModal,
  onRefresh,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedSession, setSelectedSession] = useState<string>('all');
  const [selectedModel, setSelectedModel] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [streamPaused, setStreamPaused] = useState<boolean>(false);
  const [inspectedEvent, setInspectedEvent] = useState<AgentEventItem | null>(null);

  const uniqueSessions = useMemo(
    () => Array.from(new Set(events.map((e) => e.session_id))),
    [events]
  );
  const uniqueModels = useMemo(
    () => Array.from(new Set(events.map((e) => e.model))),
    [events]
  );

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (selectedCategory !== 'all' && ev.event_type !== selectedCategory) return false;
      if (selectedSession !== 'all' && ev.session_id !== selectedSession) return false;
      if (selectedModel !== 'all' && ev.model !== selectedModel) return false;
      if (selectedStatus !== 'all' && ev.status !== selectedStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${ev.session_id} ${ev.agent_name} ${ev.model} ${ev.event_type} ${ev.tool_name || ''} ${ev.correlation_id} ${ev.payload_redacted}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, selectedCategory, selectedSession, selectedModel, selectedStatus, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Filter & WebSocket Stream Controls */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Live Hermes Agent Event Stream</h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
              <span className={wsConnected ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {wsConnected ? 'WebSocket Stream Connected (/ws)' : 'WebSocket Reconnecting'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{filteredEvents.length} events matched</span>
              <span aria-hidden="true">·</span>
              <span>Sensitive arguments automatically redacted</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setStreamPaused((p) => !p)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                streamPaused
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-[#0B0D11] border-[#1E2430] text-slate-300 hover:border-slate-700'
              }`}
            >
              {streamPaused ? 'Resume Live Updates' : 'Pause Stream'}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-[#0B0D11] border border-[#1E2430] hover:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Refresh Snapshot
            </button>
            <button
              type="button"
              onClick={onOpenIngestModal}
              className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Ingest Live Event
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#1E2430]" role="group" aria-label="Event category filter">
          {EVENT_CATEGORIES.map((cat) => (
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
              {cat === 'all' ? 'All Categories' : cat}
            </button>
          ))}
        </div>

        {/* Dropdown Filters: Session, Model, Status, Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="filter-session" className="block text-[11px] text-slate-400 mb-1">
              Session ID
            </label>
            <select
              id="filter-session"
              value={selectedSession}
              onChange={(e) => setSelectedSession(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded-md px-3 py-1.5 text-xs text-slate-200 font-mono"
            >
              <option value="all">All Sessions ({uniqueSessions.length})</option>
              {uniqueSessions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-model" className="block text-[11px] text-slate-400 mb-1">
              Model
            </label>
            <select
              id="filter-model"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded-md px-3 py-1.5 text-xs text-slate-200 font-mono"
            >
              <option value="all">All Models ({uniqueModels.length})</option>
              {uniqueModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-status" className="block text-[11px] text-slate-400 mb-1">
              Execution Status
            </label>
            <select
              id="filter-status"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded-md px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Statuses</option>
              <option value="ok">ok (Nominal)</option>
              <option value="running">running (In Progress)</option>
              <option value="warning">warning (Retry)</option>
              <option value="error">error (Failed)</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-search" className="block text-[11px] text-slate-400 mb-1">
              Search Correlation / Payload
            </label>
            <input
              id="filter-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by correlation ID, tool, prompt..."
              className="w-full bg-[#0B0D11] border border-[#1E2430] rounded-md px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600"
            />
          </div>
        </div>
      </div>

      {/* Main Event Stream Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2430] text-[11px] font-medium text-slate-400 bg-[#0B0D11]/60">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Session ID</th>
                <th className="py-2.5 px-4">Correlation ID</th>
                <th className="py-2.5 px-4">Agent Name</th>
                <th className="py-2.5 px-4">Model</th>
                <th className="py-2.5 px-4">Event Type</th>
                <th className="py-2.5 px-4">Tool Name</th>
                <th className="py-2.5 px-4 text-right">Duration</th>
                <th className="py-2.5 px-4 text-right">Token Usage</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2430] text-xs">
              {filteredEvents.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-slate-500">
                    No events match the active filters. Click "Ingest Live Event" to push a new telemetry record.
                  </td>
                </tr>
              ) : (
                filteredEvents.map((ev) => {
                  const totalTok = (ev.input_tokens || 0) + (ev.output_tokens || 0);
                  return (
                    <tr key={ev.event_id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleString()}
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
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                        {ev.correlation_id}
                      </td>
                      <td className="py-2.5 px-4 text-slate-200">{ev.agent_name}</td>
                      <td className="py-2.5 px-4 font-mono text-sky-400">{ev.model}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-100">{ev.event_type}</td>
                      <td className="py-2.5 px-4 font-mono text-purple-300">{ev.tool_name || '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                        {ev.duration_ms !== null ? `${ev.duration_ms.toLocaleString()} ms` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                        {totalTok > 0
                          ? `${totalTok.toLocaleString()} (${ev.input_tokens ?? 0} in / ${ev.output_tokens ?? 0} out)`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={
                            ev.status === 'error'
                              ? 'text-rose-400 font-medium'
                              : ev.status === 'warning'
                                ? 'text-amber-400 font-medium'
                                : ev.status === 'running'
                                  ? 'text-sky-400 font-medium'
                                  : 'text-emerald-400 font-medium'
                          }
                        >
                          {ev.status}
                        </span>
                        <span aria-hidden="true" className="mx-1 text-slate-600">·</span>
                        <span className="text-slate-500">{ev.provenance}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectedEvent(ev)}
                          className="text-xs text-indigo-400 hover:text-indigo-300 font-medium"
                        >
                          Payload
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Redacted Event Payload Inspector Drawer */}
      {inspectedEvent && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-100">Redacted Event Payload Inspector</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="font-mono text-indigo-400">{inspectedEvent.event_id}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="font-mono text-slate-400">Correlation {inspectedEvent.correlation_id}</span>
            </div>
            <button
              type="button"
              onClick={() => setInspectedEvent(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close Inspector
            </button>
          </div>
          <pre className="bg-[#0B0D11] border border-[#1E2430] rounded p-3 text-xs font-mono text-slate-300 overflow-x-auto">
            {JSON.stringify(JSON.parse(inspectedEvent.payload_redacted || '{}'), null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};
