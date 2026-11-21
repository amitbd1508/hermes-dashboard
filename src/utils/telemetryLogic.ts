export type MetricProvenance = 'measured' | 'calculated' | 'estimated' | 'unavailable';

export interface RawTokenRecord {
  id?: string | number;
  correlation_id: string;
  session_id: string;
  model: string;
  source: 'hermes' | 'ollama' | 'otlp';
  timestamp: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  reasoning_tokens: number | null;
  cached_tokens: number | null;
  context_window: number | null;
  duration_ms: number | null;
  eval_duration_ms?: number | null;
  provenance: MetricProvenance;
}

export interface DeduplicatedTokenRecord {
  correlation_id: string;
  session_id: string;
  model: string;
  sources: ('hermes' | 'ollama' | 'otlp')[];
  timestamp: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  reasoning_tokens: number | null;
  cached_tokens: number | null;
  context_window: number | null;
  context_utilization_pct: number | null;
  duration_ms: number | null;
  tokens_per_sec: number | null;
  provenance: MetricProvenance;
  deduplicated: boolean;
}

export interface TraceSpan {
  span_id: string;
  trace_id: string;
  parent_span_id: string | null;
  session_id: string;
  name: string;
  kind: 'user_request' | 'hermes_agent' | 'llm_request' | 'tool_execution' | 'sub_agent' | 'llm_response' | 'final_response';
  service_name: string;
  start_time_ms: number;
  end_time_ms: number;
  duration_ms: number;
  status: 'ok' | 'error' | 'unset';
  attributes: Record<string, unknown>;
  is_instrumented: boolean;
}

export interface WaterfallSpan extends TraceSpan {
  depth: number;
  offset_ms: number;
  offset_pct: number;
  width_pct: number;
}

const SENSITIVE_KEY_PATTERN = /(api[-_]?key|secret|password|passwd|token|authorization|cookie|private[-_]?key|credential|env|jwt)/i;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /\bsk-[a-zA-Z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z-_]{25,}\b/g,
  /\bghp_[0-9A-Za-z]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b/gi,
  /(password|passwd|secret|api_key|token)\s*[:=]\s*["']?[^\s"',;]+["']?/gi,
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/g,
];

/**
 * Redacts secrets, API keys, passwords, Bearer tokens, and sensitive environment variables
 * from arbitrary strings or structured argument payloads.
 */
export function redactString(input: string): string {
  if (!input) return input;
  let result = input;
  for (const regex of SENSITIVE_VALUE_PATTERNS) {
    result = result.replace(regex, (match) => {
      if (match.toLowerCase().startsWith('bearer ')) {
        return 'Bearer [REDACTED_TOKEN]';
      }
      const kvMatch = match.match(/^([a-zA-Z_]+)\s*([:=])\s*/);
      if (kvMatch) {
        return `${kvMatch[1]}${kvMatch[2]}"[REDACTED]"`;
      }
      return '[REDACTED_SECRET]';
    });
  }
  return result;
}

export function redactSensitiveData(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Deduplicates token records that share the same correlation_id across Hermes logs,
 * Ollama REST metadata, and OpenTelemetry spans so tokens are never double-counted.
 * Prefers 'measured' provenance over 'estimated'.
 */
export function deduplicateTokenUsage(records: RawTokenRecord[]): DeduplicatedTokenRecord[] {
  const byCorrelation = new Map<string, RawTokenRecord[]>();

  for (const rec of records) {
    const key = rec.correlation_id || `${rec.session_id}:${rec.timestamp}:${rec.model}`;
    const group = byCorrelation.get(key) || [];
    group.push(rec);
    byCorrelation.set(key, group);
  }

  const priority: Record<MetricProvenance, number> = {
    measured: 4,
    calculated: 3,
    estimated: 2,
    unavailable: 1,
  };

  const results: DeduplicatedTokenRecord[] = [];

  for (const [correlation_id, group] of byCorrelation.entries()) {
    // Sort so highest provenance (and Ollama hardware token counts) comes first
    const sorted = [...group].sort((a, b) => {
      const pDiff = priority[b.provenance] - priority[a.provenance];
      if (pDiff !== 0) return pDiff;
      if (a.source === 'ollama' && b.source !== 'ollama') return -1;
      if (b.source === 'ollama' && a.source !== 'ollama') return 1;
      return 0;
    });

    const primary = sorted[0];
    const sources = Array.from(new Set(group.map((g) => g.source)));

    const prompt_tokens = primary.prompt_tokens ?? sorted.find((r) => r.prompt_tokens !== null)?.prompt_tokens ?? 0;
    const completion_tokens = primary.completion_tokens ?? sorted.find((r) => r.completion_tokens !== null)?.completion_tokens ?? 0;
    const total_tokens = prompt_tokens + completion_tokens;

    const reasoning_tokens = primary.reasoning_tokens ?? sorted.find((r) => r.reasoning_tokens !== null)?.reasoning_tokens ?? null;
    const cached_tokens = primary.cached_tokens ?? sorted.find((r) => r.cached_tokens !== null)?.cached_tokens ?? null;
    const context_window = primary.context_window ?? sorted.find((r) => r.context_window !== null)?.context_window ?? null;
    const duration_ms = primary.duration_ms ?? sorted.find((r) => r.duration_ms !== null)?.duration_ms ?? null;
    const eval_duration_ms = primary.eval_duration_ms ?? sorted.find((r) => r.eval_duration_ms != null)?.eval_duration_ms ?? duration_ms;

    const context_utilization_pct =
      context_window && context_window > 0
        ? Number(((total_tokens / context_window) * 100).toFixed(2))
        : null;

    const tokens_per_sec =
      eval_duration_ms && eval_duration_ms > 0 && completion_tokens > 0
        ? Number(((completion_tokens / eval_duration_ms) * 1000).toFixed(2))
        : null;

    results.push({
      correlation_id,
      session_id: primary.session_id,
      model: primary.model,
      sources,
      timestamp: primary.timestamp,
      prompt_tokens,
      completion_tokens,
      total_tokens,
      reasoning_tokens,
      cached_tokens,
      context_window,
      context_utilization_pct,
      duration_ms,
      tokens_per_sec,
      provenance: primary.provenance,
      deduplicated: group.length > 1,
    });
  }

  return results.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export interface AggregatedTokenSummary {
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  total_reasoning_tokens: number | null;
  reasoning_provenance: MetricProvenance;
  total_cached_tokens: number | null;
  cached_provenance: MetricProvenance;
  avg_tokens_per_request: number;
  max_context_utilization_pct: number | null;
  deduplicated_duplicates_prevented: number;
  request_count: number;
}

export function calculateTokenMetrics(records: DeduplicatedTokenRecord[]): AggregatedTokenSummary {
  if (records.length === 0) {
    return {
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_tokens: 0,
      total_reasoning_tokens: null,
      reasoning_provenance: 'unavailable',
      total_cached_tokens: null,
      cached_provenance: 'unavailable',
      avg_tokens_per_request: 0,
      max_context_utilization_pct: null,
      deduplicated_duplicates_prevented: 0,
      request_count: 0,
    };
  }

  let total_input_tokens = 0;
  let total_output_tokens = 0;
  let reasoningSum = 0;
  let hasReasoning = false;
  let cachedSum = 0;
  let hasCached = false;
  let maxContextPct: number | null = null;
  let duplicatesPrevented = 0;

  for (const r of records) {
    total_input_tokens += r.prompt_tokens;
    total_output_tokens += r.completion_tokens;
    if (r.reasoning_tokens !== null) {
      reasoningSum += r.reasoning_tokens;
      hasReasoning = true;
    }
    if (r.cached_tokens !== null) {
      cachedSum += r.cached_tokens;
      hasCached = true;
    }
    if (r.context_utilization_pct !== null) {
      if (maxContextPct === null || r.context_utilization_pct > maxContextPct) {
        maxContextPct = r.context_utilization_pct;
      }
    }
    if (r.deduplicated) {
      duplicatesPrevented += r.sources.length - 1;
    }
  }

  const total_tokens = total_input_tokens + total_output_tokens;

  return {
    total_input_tokens,
    total_output_tokens,
    total_tokens,
    total_reasoning_tokens: hasReasoning ? reasoningSum : null,
    reasoning_provenance: hasReasoning ? 'measured' : 'unavailable',
    total_cached_tokens: hasCached ? cachedSum : null,
    cached_provenance: hasCached ? 'measured' : 'unavailable',
    avg_tokens_per_request: Math.round(total_tokens / records.length),
    max_context_utilization_pct: maxContextPct,
    deduplicated_duplicates_prevented: duplicatesPrevented,
    request_count: records.length,
  };
}

/**
 * Builds an ordered waterfall tree from flat OpenTelemetry spans for a trace.
 */
export function buildTraceWaterfall(spans: TraceSpan[]): {
  waterfall: WaterfallSpan[];
  trace_start_ms: number;
  trace_duration_ms: number;
  missing_instrumentation: string[];
} {
  if (spans.length === 0) {
    return {
      waterfall: [],
      trace_start_ms: 0,
      trace_duration_ms: 0,
      missing_instrumentation: ['No spans recorded for trace'],
    };
  }

  const minStart = Math.min(...spans.map((s) => s.start_time_ms));
  const maxEnd = Math.max(...spans.map((s) => s.end_time_ms));
  const totalDuration = Math.max(1, maxEnd - minStart);

  const byParent = new Map<string | null, TraceSpan[]>();
  const spanIds = new Set(spans.map((s) => s.span_id));

  for (const s of spans) {
    const parentKey = s.parent_span_id && spanIds.has(s.parent_span_id) ? s.parent_span_id : null;
    const list = byParent.get(parentKey) || [];
    list.push(s);
    byParent.set(parentKey, list);
  }

  for (const list of byParent.values()) {
    list.sort((a, b) => a.start_time_ms - b.start_time_ms);
  }

  const waterfall: WaterfallSpan[] = [];
  const visit = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) || [];
    for (const child of children) {
      const offset_ms = Math.max(0, child.start_time_ms - minStart);
      const offset_pct = Number(((offset_ms / totalDuration) * 100).toFixed(2));
      const width_pct = Number(Math.max(1.2, ((child.duration_ms / totalDuration) * 100)).toFixed(2));
      waterfall.push({
        ...child,
        depth,
        offset_ms,
        offset_pct,
        width_pct: Math.min(100 - offset_pct, width_pct),
      });
      visit(child.span_id, depth + 1);
    }
  };

  visit(null, 0);

  const kindsPresent = new Set(spans.map((s) => s.kind));
  const expectedFlow: { kind: TraceSpan['kind']; label: string }[] = [
    { kind: 'user_request', label: 'User Request Ingress Span' },
    { kind: 'hermes_agent', label: 'Hermes Agent Loop Span' },
    { kind: 'llm_request', label: 'LLM Inference Request Span' },
    { kind: 'final_response', label: 'Final Response Dispatch Span' },
  ];

  const missing_instrumentation = expectedFlow
    .filter((item) => !kindsPresent.has(item.kind))
    .map((item) => item.label);

  return {
    waterfall,
    trace_start_ms: minStart,
    trace_duration_ms: totalDuration,
    missing_instrumentation,
  };
}

/**
 * Validates user-configured integration URLs on the LAN while blocking
 * cloud metadata SSRF and unsafe schemes.
 */
export function validateEndpointUrl(urlStr: string): { valid: boolean; reason?: string } {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return { valid: false, reason: 'Only http, https, ws, and wss protocols are allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    // Block cloud link-local metadata endpoints
    if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.startsWith('169.254.')) {
      return { valid: false, reason: 'Link-local metadata addresses are blocked.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
}
