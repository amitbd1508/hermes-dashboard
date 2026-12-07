import type { MetricProvenance, DeduplicatedTokenRecord, WaterfallSpan } from '../utils/telemetryLogic';

export type NavTab =
  | 'overview'
  | 'live-activity'
  | 'llm-monitoring'
  | 'token-analytics'
  | 'tool-monitoring'
  | 'sessions'
  | 'ollama-monitor'
  | 'system-monitoring'
  | 'distributed-tracing'
  | 'projects'
  | 'configuration';

export type TimeRangeKey = '15m' | '1h' | '24h' | '7d' | '30d' | 'custom';

export interface OverviewResponse {
  range: string;
  window: { startIso: string; endIso: string };
  metrics: {
    total_sessions: number;
    active_sessions: number;
    total_llm_requests: number;
    total_tool_calls: number;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    reasoning_tokens: number | null;
    cached_tokens: number | null;
    avg_inference_latency_ms: number | null;
    error_rate_pct: number;
    deduplicated_duplicates_prevented: number;
  };
  ollama_status: {
    endpoint: string;
    reachable: boolean;
    last_checked: string;
    latency_ms: number | null;
    error: string | null;
    installed_models: any[];
    running_models: any[];
  };
  charts: {
    timeline: {
      time: string;
      input_tokens: number;
      output_tokens: number;
      total_tokens: number;
      requests: number;
      avg_tps: number;
      tool_calls: number;
    }[];
    tool_frequency: {
      name: string;
      category: string;
      count: number;
      errors: number;
      avg_duration_ms: number;
    }[];
    model_distribution: {
      model: string;
      requests: number;
      total_tokens: number;
      input_tokens: number;
      output_tokens: number;
    }[];
  };
  recent_events: AgentEventItem[];
}

export interface AgentEventItem {
  event_id: string;
  correlation_id: string;
  session_id: string;
  agent_name: string;
  model: string;
  event_type: string;
  tool_name: string | null;
  duration_ms: number | null;
  status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  provenance: MetricProvenance;
  payload_redacted: string;
  timestamp: string;
}

export interface TraceSummaryItem {
  trace_id: string;
  session_id: string;
  root_name: string;
  span_count: number;
  status: string;
  start_time_ms: number;
  duration_ms: number;
  missing_instrumentation: string[];
  waterfall: WaterfallSpan[];
}

export type { MetricProvenance, DeduplicatedTokenRecord, WaterfallSpan };
