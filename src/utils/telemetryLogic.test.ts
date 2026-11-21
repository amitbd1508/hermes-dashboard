import test from 'node:test';
import assert from 'node:assert/strict';
import {
  redactSensitiveData,
  redactString,
  deduplicateTokenUsage,
  calculateTokenMetrics,
  buildTraceWaterfall,
  validateEndpointUrl,
  type RawTokenRecord,
  type TraceSpan,
} from './telemetryLogic';

test('redactSensitiveData masks API keys, passwords, and Bearer tokens', () => {
  const raw = {
    command: 'curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" https://api.example.com',
    api_key: 'sk-proj-1234567890abcdefghijklmno',
    nested: {
      OPENAI_API_KEY: 'sk-99999999999999999999',
      safe_arg: '/home/pi/workspace/agent.py',
      inline: 'export password=supersecretvalue123',
    },
  };

  const redacted = redactSensitiveData(raw) as Record<string, any>;
  assert.equal(redacted.api_key, '[REDACTED]');
  assert.equal(redacted.nested.OPENAI_API_KEY, '[REDACTED]');
  assert.equal(redacted.nested.safe_arg, '/home/pi/workspace/agent.py');
  assert.ok(!redacted.command.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'));
  assert.ok(redacted.command.includes('Bearer [REDACTED_TOKEN]'));
  assert.ok(!redacted.nested.inline.includes('supersecretvalue123'));
  assert.ok(!redactString('key is AIzaSyD-123456789012345678901234567890').includes('AIzaSyD'));
});

test('deduplicateTokenUsage prevents double-counting across Hermes and Ollama logs', () => {
  const records: RawTokenRecord[] = [
    {
      correlation_id: 'req-corr-101',
      session_id: 'sess-01',
      model: 'qwen3.5:9b',
      source: 'hermes',
      timestamp: '2026-11-21T12:00:00Z',
      prompt_tokens: 1250,
      completion_tokens: 340,
      reasoning_tokens: null,
      cached_tokens: null,
      context_window: 65536,
      duration_ms: 4200,
      provenance: 'estimated',
    },
    {
      correlation_id: 'req-corr-101',
      session_id: 'sess-01',
      model: 'qwen3.5:9b',
      source: 'ollama',
      timestamp: '2026-11-21T12:00:01Z',
      prompt_tokens: 1200,
      completion_tokens: 350,
      reasoning_tokens: 110,
      cached_tokens: 400,
      context_window: 65536,
      duration_ms: 4150,
      eval_duration_ms: 3500,
      provenance: 'measured',
    },
    {
      correlation_id: 'req-corr-102',
      session_id: 'sess-01',
      model: 'qwen3-4b-64k',
      source: 'ollama',
      timestamp: '2026-11-21T12:05:00Z',
      prompt_tokens: 800,
      completion_tokens: 200,
      reasoning_tokens: null,
      cached_tokens: null,
      context_window: 65536,
      duration_ms: 1900,
      eval_duration_ms: 1600,
      provenance: 'measured',
    },
  ];

  const deduped = deduplicateTokenUsage(records);
  assert.equal(deduped.length, 2);

  const corr101 = deduped.find((d) => d.correlation_id === 'req-corr-101')!;
  assert.equal(corr101.deduplicated, true);
  assert.equal(corr101.provenance, 'measured');
  // Prefers measured Ollama count (1200 + 350 = 1550) and does NOT sum 1250 + 1200
  assert.equal(corr101.prompt_tokens, 1200);
  assert.equal(corr101.completion_tokens, 350);
  assert.equal(corr101.total_tokens, 1550);
  assert.equal(corr101.tokens_per_sec, 100);

  const summary = calculateTokenMetrics(deduped);
  assert.equal(summary.total_input_tokens, 2000);
  assert.equal(summary.total_output_tokens, 550);
  assert.equal(summary.total_tokens, 2550);
  assert.equal(summary.total_reasoning_tokens, 110);
  assert.equal(summary.deduplicated_duplicates_prevented, 1);
});

test('buildTraceWaterfall computes hierarchy depth and missing instrumentation', () => {
  const spans: TraceSpan[] = [
    {
      span_id: 'sp-1',
      trace_id: 'tr-1',
      parent_span_id: null,
      session_id: 'sess-01',
      name: 'POST /agent/chat',
      kind: 'user_request',
      service_name: 'hermes-gateway',
      start_time_ms: 1000,
      end_time_ms: 3000,
      duration_ms: 2000,
      status: 'ok',
      attributes: {},
      is_instrumented: true,
    },
    {
      span_id: 'sp-2',
      trace_id: 'tr-1',
      parent_span_id: 'sp-1',
      session_id: 'sess-01',
      name: 'hermes.react_loop',
      kind: 'hermes_agent',
      service_name: 'hermes-agent',
      start_time_ms: 1050,
      end_time_ms: 2950,
      duration_ms: 1900,
      status: 'ok',
      attributes: {},
      is_instrumented: true,
    },
    {
      span_id: 'sp-3',
      trace_id: 'tr-1',
      parent_span_id: 'sp-2',
      session_id: 'sess-01',
      name: 'ollama.chat qwen3.5:9b',
      kind: 'llm_request',
      service_name: 'ollama-mac-m1',
      start_time_ms: 1100,
      end_time_ms: 2100,
      duration_ms: 1000,
      status: 'ok',
      attributes: {},
      is_instrumented: true,
    },
  ];

  const result = buildTraceWaterfall(spans);
  assert.equal(result.waterfall.length, 3);
  assert.equal(result.waterfall[0].depth, 0);
  assert.equal(result.waterfall[1].depth, 1);
  assert.equal(result.waterfall[2].depth, 2);
  assert.equal(result.trace_duration_ms, 2000);
  assert.ok(result.missing_instrumentation.includes('Final Response Dispatch Span'));
});

test('validateEndpointUrl allows LAN IPs and blocks cloud metadata SSRF', () => {
  assert.equal(validateEndpointUrl('http://192.168.4.46:11434').valid, true);
  assert.equal(validateEndpointUrl('http://192.168.4.80:3000').valid, true);
  assert.equal(validateEndpointUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateEndpointUrl('file:///etc/passwd').valid, false);
});
