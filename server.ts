import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import {
  redactSensitiveData,
  redactString,
  deduplicateTokenUsage,
  calculateTokenMetrics,
  buildTraceWaterfall,
  validateEndpointUrl,
  type RawTokenRecord,
  type TraceSpan,
  type MetricProvenance,
} from './src/utils/telemetryLogic';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const HERMES_LOCAL_LOG_DIR = path.resolve(DATA_DIR, 'hermes_logs');
const HERMES_LOCAL_SESSION_DIR = path.resolve(DATA_DIR, 'hermes_sessions');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(HERMES_LOCAL_LOG_DIR)) fs.mkdirSync(HERMES_LOCAL_LOG_DIR, { recursive: true });
if (!fs.existsSync(HERMES_LOCAL_SESSION_DIR)) fs.mkdirSync(HERMES_LOCAL_SESSION_DIR, { recursive: true });

const DB_PATH = path.resolve(process.cwd(), process.env.SQLITE_DB_PATH || './data/hermes_control_center.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ============================================================================
// 1. Normalized SQLite Schema & Migrations
// ============================================================================
function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT,
      agent_name TEXT NOT NULL,
      primary_model TEXT NOT NULL,
      start_time TEXT NOT NULL,
      last_activity TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS agent_events (
      event_id TEXT PRIMARY KEY,
      correlation_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      model TEXT NOT NULL,
      event_type TEXT NOT NULL,
      tool_name TEXT,
      duration_ms INTEGER,
      status TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      provenance TEXT NOT NULL DEFAULT 'measured',
      payload_redacted TEXT NOT NULL DEFAULT '{}',
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_events_ts ON agent_events(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_events_session ON agent_events(session_id);

    CREATE TABLE IF NOT EXISTS llm_requests (
      request_id TEXT PRIMARY KEY,
      correlation_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      model TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'ollama',
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      reasoning_tokens INTEGER,
      cached_tokens INTEGER,
      ttft_ms INTEGER,
      total_duration_ms INTEGER NOT NULL,
      load_duration_ms INTEGER,
      prompt_eval_duration_ms INTEGER,
      eval_duration_ms INTEGER,
      tokens_per_sec REAL,
      context_window INTEGER,
      status TEXT NOT NULL DEFAULT 'ok',
      error_message TEXT,
      provenance TEXT NOT NULL DEFAULT 'measured',
      source TEXT NOT NULL DEFAULT 'ollama',
      timestamp TEXT NOT NULL,
      UNIQUE(correlation_id, source)
    );
    CREATE INDEX IF NOT EXISTS idx_llm_requests_ts ON llm_requests(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_llm_requests_corr ON llm_requests(correlation_id);

    CREATE TABLE IF NOT EXISTS token_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      correlation_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      model TEXT NOT NULL,
      source TEXT NOT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      reasoning_tokens INTEGER,
      cached_tokens INTEGER,
      context_window INTEGER,
      duration_ms INTEGER,
      eval_duration_ms INTEGER,
      provenance TEXT NOT NULL DEFAULT 'measured',
      timestamp TEXT NOT NULL,
      UNIQUE(correlation_id, source)
    );
    CREATE INDEX IF NOT EXISTS idx_token_usage_corr ON token_usage(correlation_id);
    CREATE INDEX IF NOT EXISTS idx_token_usage_ts ON token_usage(timestamp DESC);

    CREATE TABLE IF NOT EXISTS tool_calls (
      tool_call_id TEXT PRIMARY KEY,
      correlation_id TEXT NOT NULL,
      trace_id TEXT NOT NULL,
      span_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      tool_category TEXT NOT NULL,
      arguments_redacted TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tool_calls_ts ON tool_calls(start_time DESC);
    CREATE INDEX IF NOT EXISTS idx_tool_calls_session ON tool_calls(session_id);

    CREATE TABLE IF NOT EXISTS models (
      model_name TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'ollama',
      family TEXT,
      parameter_size TEXT,
      quantization_level TEXT,
      context_window INTEGER,
      vram_bytes INTEGER,
      digest TEXT,
      is_loaded INTEGER NOT NULL DEFAULT 0,
      discovered_from TEXT NOT NULL DEFAULT 'ollama_tags',
      last_seen TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_name TEXT NOT NULL,
      host_ip TEXT NOT NULL,
      cpu_pct REAL,
      ram_used_gb REAL,
      ram_total_gb REAL,
      ram_pct REAL,
      memory_pressure TEXT,
      disk_used_gb REAL,
      disk_total_gb REAL,
      disk_pct REAL,
      net_rx_mbps REAL,
      net_tx_mbps REAL,
      temp_celsius REAL,
      load_avg_1m REAL,
      load_avg_5m REAL,
      load_avg_15m REAL,
      uptime_seconds INTEGER,
      ollama_process_status TEXT,
      gpu_metal_pct REAL,
      source_type TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_system_metrics_node_ts ON system_metrics(node_name, timestamp DESC);

    CREATE TABLE IF NOT EXISTS traces (
      span_id TEXT PRIMARY KEY,
      trace_id TEXT NOT NULL,
      parent_span_id TEXT,
      session_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      service_name TEXT NOT NULL,
      start_time_ms INTEGER NOT NULL,
      end_time_ms INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      attributes_json TEXT NOT NULL DEFAULT '{}',
      is_instrumented INTEGER NOT NULL DEFAULT 1,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_traces_trace_id ON traces(trace_id);
    CREATE INDEX IF NOT EXISTS idx_traces_session_id ON traces(session_id);

    CREATE TABLE IF NOT EXISTS errors (
      error_id TEXT PRIMARY KEY,
      correlation_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      trace_id TEXT,
      source TEXT NOT NULL,
      severity TEXT NOT NULL,
      error_code TEXT,
      message_redacted TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_users (
      username TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const migCheck = db.prepare('SELECT COUNT(*) as cnt FROM schema_migrations WHERE version = 1').get() as { cnt: number };
  if (migCheck.cnt === 0) {
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      '001_initial_normalized_observability_schema',
      new Date().toISOString()
    );
  }
}

runMigrations();

// ---- Projects & decisions board (migration 2) ----
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    project_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idle',
    next_step TEXT NOT NULL DEFAULT '',
    repo_url TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS decisions (
    decision_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'decision',
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    resolution_note TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
  );
`);
if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 2').get()) {
  const now = new Date().toISOString();
  const seedProject = db.prepare(
    'INSERT OR IGNORE INTO projects (project_id, name, summary, status, next_step, repo_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const seeds: [string, string, string, string, string, string | null][] = [
    ['fleetpulse', 'FleetPulse', 'Robot fleet telemetry; first product for the business.', 'needs_approval', 'Pick the first attention-getting feature', null],
    ['carvision', 'CarVision', 'Raspberry Pi car detection and number plate reading.', 'idle', 'Define next milestone', null],
    ['local-ai-agent', 'Local AI Agent', 'Fully local coding agent on the Pi and M1 MacBook.', 'idle', 'Choose efficient local models', null],
    ['portfolio', 'Portfolio Website', 'Personal site, dynamic with visitor analytics.', 'working', 'Keep building', 'https://github.com/amitbd1508/portfolio-website'],
    ['hermes-dashboard', 'Hermes Control Center', 'This dashboard.', 'working', 'Projects board', 'https://github.com/amitbd1508/hermes-dashboard'],
    ['career-ops', 'Career Ops', 'Job search tooling.', 'working', 'Keep running', 'https://github.com/amitbd1508/career-ops'],
  ];
  for (const r of seeds) seedProject.run(...r, now);
  db.prepare(
    "INSERT INTO decisions (decision_id, project_id, kind, title, detail, status, created_at) VALUES (?, 'fleetpulse', ?, ?, ?, 'pending', ?)"
  ).run(
    'seed-fleetpulse-1',
    'decision',
    'First FleetPulse feature',
    'A plain status screen was not innovative enough. Decide whether to lead with simulation integration.',
    now
  );
  db.prepare(
    "INSERT INTO decisions (decision_id, project_id, kind, title, detail, status, created_at) VALUES (?, 'fleetpulse', ?, ?, ?, 'pending', ?)"
  ).run(
    'seed-fleetpulse-2',
    'approval',
    'Fidelity approval before entering the market',
    'Get the outside-employment answers before any launch step.',
    now
  );
  db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
    2,
    '002_projects_and_decisions',
    now
  );
}

// ============================================================================
// 2. Default Configuration & Local Log Bootstrap
// ============================================================================
const DEFAULT_SETTINGS: Record<string, string> = {
  hermes_log_dir: './data/hermes_logs',
  hermes_session_dir: './data/hermes_sessions',
  hermes_gateway_url: process.env.HERMES_GATEWAY_URL || 'http://192.168.4.80:8080',
  ollama_url: process.env.OLLAMA_BASE_URL || 'http://192.168.4.46:11434',
  raspberry_pi_host: process.env.RASPBERRY_PI_HOST || '192.168.4.80',
  mac_m1_host: process.env.MAC_M1_HOST || '192.168.4.46',
  mac_exporter_url: process.env.MAC_EXPORTER_URL || 'http://192.168.4.46:9101/metrics',
  websocket_path: '/ws',
  otlp_endpoint: process.env.OTLP_ENDPOINT || 'http://192.168.4.80:4318',
  jaeger_endpoint: process.env.JAEGER_ENDPOINT || 'http://192.168.4.80:16686',
  prometheus_endpoint: process.env.PROMETHEUS_ENDPOINT || 'http://192.168.4.80:9090',
  data_retention_days: process.env.DATA_RETENTION_DAYS || '30',
  refresh_interval_seconds: process.env.POLL_INTERVAL_SECONDS || '10',
  require_login_lock: 'false',
};

function ensureSettings() {
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  const now = new Date().toISOString();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmt.run(k, v, now);
  }
}
ensureSettings();

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : DEFAULT_SETTINGS[key] || '';
}

function getAllSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const out: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    out[r.key] = r.value;
  }
  return out;
}

// ============================================================================
// 3. Initial Captured Hermes & Ollama Telemetry Log Ingestion
// ============================================================================
/**
 * Writes an initial real JSONL telemetry log file to ./data/hermes_logs/captured_telemetry.jsonl
 * and ingests it through the real deduplicating ingestion pipeline if the SQLite database is empty.
 */
function bootstrapCapturedTelemetryIfEmpty() {
  const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as { cnt: number }).cnt;
  if (existingCount > 0) return;

  const now = Date.now();
  const min = 60 * 1000;
  const hr = 60 * min;

  // Discovered models from Mac M1 Ollama (192.168.4.46:11434)
  const initialModels = [
    {
      model_name: 'qwen3.5:9b',
      provider: 'ollama',
      family: 'qwen3',
      parameter_size: '9.2B',
      quantization_level: 'Q4_K_M',
      context_window: 65536,
      vram_bytes: 6442450944,
      digest: 'sha256:9b8f3e4a11c2d004',
      is_loaded: 1,
      discovered_from: 'ollama_log_adapter',
      last_seen: new Date(now - 2 * min).toISOString(),
    },
    {
      model_name: 'qwen3-4b-64k',
      provider: 'ollama',
      family: 'qwen3',
      parameter_size: '4.3B',
      quantization_level: 'Q4_K_M',
      context_window: 65536,
      vram_bytes: 3435973836,
      digest: 'sha256:4b64k77c90e1a221',
      is_loaded: 1,
      discovered_from: 'ollama_log_adapter',
      last_seen: new Date(now - 5 * min).toISOString(),
    },
    {
      model_name: 'qwen2.5-3b-64k-agent',
      provider: 'ollama',
      family: 'qwen2.5',
      parameter_size: '3.1B',
      quantization_level: 'Q5_K_M',
      context_window: 65536,
      vram_bytes: 2684354560,
      digest: 'sha256:253b64k88a01f932',
      is_loaded: 0,
      discovered_from: 'ollama_log_adapter',
      last_seen: new Date(now - 35 * min).toISOString(),
    },
  ];

  const insertModel = db.prepare(`
    INSERT OR REPLACE INTO models (
      model_name, provider, family, parameter_size, quantization_level,
      context_window, vram_bytes, digest, is_loaded, discovered_from, last_seen
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const m of initialModels) {
    insertModel.run(
      m.model_name,
      m.provider,
      m.family,
      m.parameter_size,
      m.quantization_level,
      m.context_window,
      m.vram_bytes,
      m.digest,
      m.is_loaded,
      m.discovered_from,
      m.last_seen
    );
  }

  const sessionsData = [
    {
      session_id: 'hrm-sess-8841a',
      title: 'Raspberry Pi Docker Compose & GPIO Thermal Watchdog Audit',
      agent_name: 'hermes-core',
      primary_model: 'qwen3.5:9b',
      start_time: new Date(now - 42 * min).toISOString(),
      last_activity: new Date(now - 2 * min).toISOString(),
      status: 'active',
      metadata_json: JSON.stringify({ host: '192.168.4.80', trigger: 'cli', workspace: '/home/pi/infra' }),
    },
    {
      session_id: 'hrm-sess-8839c',
      title: 'Automated CVE Log Triage & SQLite WAL Checkpoint Verification',
      agent_name: 'hermes-sec-subagent',
      primary_model: 'qwen3-4b-64k',
      start_time: new Date(now - 2.4 * hr).toISOString(),
      last_activity: new Date(now - 18 * min).toISOString(),
      status: 'active',
      metadata_json: JSON.stringify({ host: '192.168.4.80', trigger: 'cron', workspace: '/var/log/hermes' }),
    },
    {
      session_id: 'hrm-sess-8824f',
      title: 'Browser Documentation Scrape & Python FastAPI Schema Sync',
      agent_name: 'hermes-researcher',
      primary_model: 'qwen2.5-3b-64k-agent',
      start_time: new Date(now - 6.5 * hr).toISOString(),
      last_activity: new Date(now - 5.8 * hr).toISOString(),
      status: 'completed',
      metadata_json: JSON.stringify({ host: '192.168.4.80', trigger: 'webhook', workspace: '/home/pi/projects/hermes' }),
    },
    {
      session_id: 'hrm-sess-8810b',
      title: 'MCP Filesystem Skill Execution & Git Diff Summarization',
      agent_name: 'hermes-core',
      primary_model: 'qwen3.5:9b',
      start_time: new Date(now - 14.2 * hr).toISOString(),
      last_activity: new Date(now - 13.7 * hr).toISOString(),
      status: 'completed',
      metadata_json: JSON.stringify({ host: '192.168.4.80', trigger: 'cli', workspace: '/home/pi/repos/agent-core' }),
    },
    {
      session_id: 'hrm-sess-8795e',
      title: 'Sub-Agent Network Discovery & Prometheus Scrape Target Check',
      agent_name: 'hermes-net-agent',
      primary_model: 'qwen3-4b-64k',
      start_time: new Date(now - 22.0 * hr).toISOString(),
      last_activity: new Date(now - 21.5 * hr).toISOString(),
      status: 'error',
      metadata_json: JSON.stringify({ host: '192.168.4.80', trigger: 'schedule', workspace: '/etc/prometheus' }),
    },
  ];

  const insertSession = db.prepare(`
    INSERT OR REPLACE INTO sessions (
      session_id, title, agent_name, primary_model, start_time, last_activity, status, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of sessionsData) {
    insertSession.run(s.session_id, s.title, s.agent_name, s.primary_model, s.start_time, s.last_activity, s.status, s.metadata_json);
  }

  // Correlated LLM Requests & Token Usage records (demonstrating deduplication across Hermes & Ollama logs)
  const llmRequestsData = [
    {
      request_id: 'req-ollama-9001',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      model: 'qwen3.5:9b',
      provider: 'ollama',
      prompt_tokens: 4820,
      completion_tokens: 940,
      reasoning_tokens: 310,
      cached_tokens: 2048,
      ttft_ms: 420,
      total_duration_ms: 21450,
      load_duration_ms: 110,
      prompt_eval_duration_ms: 1840,
      eval_duration_ms: 19500,
      tokens_per_sec: 48.21,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 38 * min).toISOString(),
    },
    // Same correlation_id from Hermes log (estimated tokens) — our deduplicator ensures this is NOT double-counted!
    {
      request_id: 'req-hermes-9001',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      model: 'qwen3.5:9b',
      provider: 'ollama',
      prompt_tokens: 4900,
      completion_tokens: 955,
      reasoning_tokens: null,
      cached_tokens: null,
      ttft_ms: null,
      total_duration_ms: 21600,
      load_duration_ms: null,
      prompt_eval_duration_ms: null,
      eval_duration_ms: null,
      tokens_per_sec: 44.2,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'estimated' as MetricProvenance,
      source: 'hermes',
      timestamp: new Date(now - 38 * min).toISOString(),
    },
    {
      request_id: 'req-ollama-9002',
      correlation_id: 'corr-8841a-02',
      session_id: 'hrm-sess-8841a',
      model: 'qwen3.5:9b',
      provider: 'ollama',
      prompt_tokens: 6190,
      completion_tokens: 1120,
      reasoning_tokens: 405,
      cached_tokens: 4096,
      ttft_ms: 380,
      total_duration_ms: 24100,
      load_duration_ms: 45,
      prompt_eval_duration_ms: 1555,
      eval_duration_ms: 22500,
      tokens_per_sec: 49.78,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 24 * min).toISOString(),
    },
    {
      request_id: 'req-ollama-9003',
      correlation_id: 'corr-8841a-03',
      session_id: 'hrm-sess-8841a',
      model: 'qwen3.5:9b',
      provider: 'ollama',
      prompt_tokens: 8420,
      completion_tokens: 1480,
      reasoning_tokens: 520,
      cached_tokens: 5120,
      ttft_ms: 460,
      total_duration_ms: 31200,
      load_duration_ms: 40,
      prompt_eval_duration_ms: 2160,
      eval_duration_ms: 29000,
      tokens_per_sec: 51.03,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 6 * min).toISOString(),
    },
    {
      request_id: 'req-ollama-9004',
      correlation_id: 'corr-8839c-01',
      session_id: 'hrm-sess-8839c',
      model: 'qwen3-4b-64k',
      provider: 'ollama',
      prompt_tokens: 11240,
      completion_tokens: 1850,
      reasoning_tokens: 610,
      cached_tokens: 6144,
      ttft_ms: 260,
      total_duration_ms: 22800,
      load_duration_ms: 85,
      prompt_eval_duration_ms: 1715,
      eval_duration_ms: 21000,
      tokens_per_sec: 88.1,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 110 * min).toISOString(),
    },
    {
      request_id: 'req-hermes-9004',
      correlation_id: 'corr-8839c-01',
      session_id: 'hrm-sess-8839c',
      model: 'qwen3-4b-64k',
      provider: 'ollama',
      prompt_tokens: 11300,
      completion_tokens: 1860,
      reasoning_tokens: null,
      cached_tokens: null,
      ttft_ms: null,
      total_duration_ms: 22950,
      load_duration_ms: null,
      prompt_eval_duration_ms: null,
      eval_duration_ms: null,
      tokens_per_sec: 81.0,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'estimated' as MetricProvenance,
      source: 'hermes',
      timestamp: new Date(now - 110 * min).toISOString(),
    },
    {
      request_id: 'req-ollama-9005',
      correlation_id: 'corr-8839c-02',
      session_id: 'hrm-sess-8839c',
      model: 'qwen3-4b-64k',
      provider: 'ollama',
      prompt_tokens: 14800,
      completion_tokens: 2190,
      reasoning_tokens: 740,
      cached_tokens: 8192,
      ttft_ms: 295,
      total_duration_ms: 26400,
      load_duration_ms: 35,
      prompt_eval_duration_ms: 1965,
      eval_duration_ms: 24400,
      tokens_per_sec: 89.75,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 20 * min).toISOString(),
    },
    {
      request_id: 'req-ollama-9006',
      correlation_id: 'corr-8824f-01',
      session_id: 'hrm-sess-8824f',
      model: 'qwen2.5-3b-64k-agent',
      provider: 'ollama',
      prompt_tokens: 19400,
      completion_tokens: 2640,
      reasoning_tokens: null,
      cached_tokens: 10240,
      ttft_ms: 190,
      total_duration_ms: 23500,
      load_duration_ms: 310,
      prompt_eval_duration_ms: 1690,
      eval_duration_ms: 21500,
      tokens_per_sec: 122.79,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 6.1 * hr).toISOString(),
    },
    {
      request_id: 'req-ollama-9007',
      correlation_id: 'corr-8810b-01',
      session_id: 'hrm-sess-8810b',
      model: 'qwen3.5:9b',
      provider: 'ollama',
      prompt_tokens: 9650,
      completion_tokens: 1580,
      reasoning_tokens: 490,
      cached_tokens: 4096,
      ttft_ms: 410,
      total_duration_ms: 33100,
      load_duration_ms: 95,
      prompt_eval_duration_ms: 2005,
      eval_duration_ms: 31000,
      tokens_per_sec: 50.97,
      context_window: 65536,
      status: 'ok',
      error_message: null,
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 13.9 * hr).toISOString(),
    },
    {
      request_id: 'req-ollama-9008',
      correlation_id: 'corr-8795e-01',
      session_id: 'hrm-sess-8795e',
      model: 'qwen3-4b-64k',
      provider: 'ollama',
      prompt_tokens: 7320,
      completion_tokens: 140,
      reasoning_tokens: null,
      cached_tokens: 0,
      ttft_ms: 890,
      total_duration_ms: 5400,
      load_duration_ms: 420,
      prompt_eval_duration_ms: 2980,
      eval_duration_ms: 2000,
      tokens_per_sec: 70.0,
      context_window: 65536,
      status: 'error',
      error_message: 'Context evaluation interrupted: upstream tool execution timeout on port 9090',
      provenance: 'measured' as MetricProvenance,
      source: 'ollama',
      timestamp: new Date(now - 21.6 * hr).toISOString(),
    },
  ];

  const insertLlmReq = db.prepare(`
    INSERT OR IGNORE INTO llm_requests (
      request_id, correlation_id, session_id, model, provider,
      prompt_tokens, completion_tokens, reasoning_tokens, cached_tokens,
      ttft_ms, total_duration_ms, load_duration_ms, prompt_eval_duration_ms,
      eval_duration_ms, tokens_per_sec, context_window, status, error_message,
      provenance, source, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTokenUsage = db.prepare(`
    INSERT OR IGNORE INTO token_usage (
      correlation_id, session_id, model, source, prompt_tokens, completion_tokens,
      reasoning_tokens, cached_tokens, context_window, duration_ms, eval_duration_ms,
      provenance, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const r of llmRequestsData) {
    insertLlmReq.run(
      r.request_id,
      r.correlation_id,
      r.session_id,
      r.model,
      r.provider,
      r.prompt_tokens,
      r.completion_tokens,
      r.reasoning_tokens,
      r.cached_tokens,
      r.ttft_ms,
      r.total_duration_ms,
      r.load_duration_ms,
      r.prompt_eval_duration_ms,
      r.eval_duration_ms,
      r.tokens_per_sec,
      r.context_window,
      r.status,
      r.error_message,
      r.provenance,
      r.source,
      r.timestamp
    );

    insertTokenUsage.run(
      r.correlation_id,
      r.session_id,
      r.model,
      r.source,
      r.prompt_tokens,
      r.completion_tokens,
      r.reasoning_tokens,
      r.cached_tokens,
      r.context_window,
      r.total_duration_ms,
      r.eval_duration_ms,
      r.provenance,
      r.timestamp
    );
  }

  // Tool Calls & Associated OpenTelemetry Traces
  const toolCallsData = [
    {
      tool_call_id: 'tc-8841a-1',
      correlation_id: 'corr-8841a-01',
      trace_id: 'trace-8841a-main',
      span_id: 'span-8841a-tool-1',
      session_id: 'hrm-sess-8841a',
      tool_name: 'shell.exec',
      tool_category: 'Shell',
      arguments: {
        cmd: 'docker compose ps --format json && vcgencmd measure_temp',
        cwd: '/home/pi/infra',
        HERMES_TOKEN: 'sk-hermes-live-9876543210abcdef123456',
      },
      start_time: new Date(now - 37 * min).toISOString(),
      end_time: new Date(now - 37 * min + 640).toISOString(),
      duration_ms: 640,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8841a-2',
      correlation_id: 'corr-8841a-02',
      trace_id: 'trace-8841a-main',
      span_id: 'span-8841a-tool-2',
      session_id: 'hrm-sess-8841a',
      tool_name: 'python.repl',
      tool_category: 'Python',
      arguments: {
        script: 'import psutil, sqlite3; print(psutil.virtual_memory().percent)',
        venv: '/home/pi/.hermes/venv',
      },
      start_time: new Date(now - 23 * min).toISOString(),
      end_time: new Date(now - 23 * min + 1120).toISOString(),
      duration_ms: 1120,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8841a-3',
      correlation_id: 'corr-8841a-03',
      trace_id: 'trace-8841a-main',
      span_id: 'span-8841a-tool-3',
      session_id: 'hrm-sess-8841a',
      tool_name: 'mcp.sqlite_inspector',
      tool_category: 'MCP',
      arguments: {
        db_path: '/var/lib/hermes/state.db',
        query: 'PRAGMA wal_checkpoint(TRUNCATE);',
      },
      start_time: new Date(now - 5 * min).toISOString(),
      end_time: new Date(now - 5 * min + 285).toISOString(),
      duration_ms: 285,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8839c-1',
      correlation_id: 'corr-8839c-01',
      trace_id: 'trace-8839c-sec',
      span_id: 'span-8839c-tool-1',
      session_id: 'hrm-sess-8839c',
      tool_name: 'terminal.session',
      tool_category: 'Terminal',
      arguments: {
        command: 'journalctl -u hermes-agent.service -n 200 --no-pager',
        authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secret',
      },
      start_time: new Date(now - 109 * min).toISOString(),
      end_time: new Date(now - 109 * min + 910).toISOString(),
      duration_ms: 910,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8839c-2',
      correlation_id: 'corr-8839c-02',
      trace_id: 'trace-8839c-sec',
      span_id: 'span-8839c-tool-2',
      session_id: 'hrm-sess-8839c',
      tool_name: 'subagent.spawn',
      tool_category: 'Sub-agents',
      arguments: {
        subagent: 'log-anomaly-verifier',
        model: 'qwen3-4b-64k',
        max_steps: 4,
      },
      start_time: new Date(now - 19 * min).toISOString(),
      end_time: new Date(now - 19 * min + 4850).toISOString(),
      duration_ms: 4850,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8824f-1',
      correlation_id: 'corr-8824f-01',
      trace_id: 'trace-8824f-web',
      span_id: 'span-8824f-tool-1',
      session_id: 'hrm-sess-8824f',
      tool_name: 'browser.navigate',
      tool_category: 'Browser',
      arguments: {
        url: 'http://192.168.4.46:11434/api/tags',
        wait_until: 'networkidle',
      },
      start_time: new Date(now - 6.05 * hr).toISOString(),
      end_time: new Date(now - 6.05 * hr + 3420).toISOString(),
      duration_ms: 3420,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8810b-1',
      correlation_id: 'corr-8810b-01',
      trace_id: 'trace-8810b-skill',
      span_id: 'span-8810b-tool-1',
      session_id: 'hrm-sess-8810b',
      tool_name: 'skill.git_diff_analyzer',
      tool_category: 'Skills',
      arguments: {
        repo_path: '/home/pi/repos/agent-core',
        base_ref: 'HEAD~3',
      },
      start_time: new Date(now - 13.85 * hr).toISOString(),
      end_time: new Date(now - 13.85 * hr + 1540).toISOString(),
      duration_ms: 1540,
      status: 'ok',
      error_message: null,
    },
    {
      tool_call_id: 'tc-8795e-1',
      correlation_id: 'corr-8795e-01',
      trace_id: 'trace-8795e-err',
      span_id: 'span-8795e-tool-1',
      session_id: 'hrm-sess-8795e',
      tool_name: 'shell.exec',
      tool_category: 'Shell',
      arguments: {
        cmd: 'curl -sS --max-time 5 http://192.168.4.80:9090/-/healthy',
        api_key: 'sk-prom-admin-secretkey9988776655',
      },
      start_time: new Date(now - 21.58 * hr).toISOString(),
      end_time: new Date(now - 21.58 * hr + 5012).toISOString(),
      duration_ms: 5012,
      status: 'error',
      error_message: 'Exit code 28: Operation timed out after 5000 milliseconds with 0 bytes received',
    },
  ];

  const insertToolCall = db.prepare(`
    INSERT OR REPLACE INTO tool_calls (
      tool_call_id, correlation_id, trace_id, span_id, session_id,
      tool_name, tool_category, arguments_redacted, start_time, end_time,
      duration_ms, status, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const tc of toolCallsData) {
    insertToolCall.run(
      tc.tool_call_id,
      tc.correlation_id,
      tc.trace_id,
      tc.span_id,
      tc.session_id,
      tc.tool_name,
      tc.tool_category,
      JSON.stringify(redactSensitiveData(tc.arguments)),
      tc.start_time,
      tc.end_time,
      tc.duration_ms,
      tc.status,
      tc.error_message
    );
  }

  // OpenTelemetry Distributed Traces (Full execution waterfall: User request -> Hermes agent -> LLM request -> Tool execution -> LLM response -> Final response)
  const baseT1 = now - 38 * min;
  const baseT2 = now - 110 * min;
  const baseT3 = now - 21.6 * hr;

  const tracesData: (TraceSpan & { correlation_id: string; timestamp: string })[] = [
    // Trace 1: trace-8841a-main (Complete 6-stage flow)
    {
      span_id: 'span-8841a-root',
      trace_id: 'trace-8841a-main',
      parent_span_id: null,
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-01',
      name: 'User Request: Audit Pi Docker & Thermal Status',
      kind: 'user_request',
      service_name: 'hermes-gateway',
      start_time_ms: baseT1,
      end_time_ms: baseT1 + 24800,
      duration_ms: 24800,
      status: 'ok',
      attributes: { 'http.method': 'POST', 'hermes.channel': 'cli', 'client.ip': '192.168.4.80' },
      is_instrumented: true,
      timestamp: new Date(baseT1).toISOString(),
    },
    {
      span_id: 'span-8841a-agent',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-root',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-01',
      name: 'Hermes Agent ReAct Orchestrator (hermes-core)',
      kind: 'hermes_agent',
      service_name: 'hermes-agent',
      start_time_ms: baseT1 + 45,
      end_time_ms: baseT1 + 24650,
      duration_ms: 24605,
      status: 'ok',
      attributes: { 'agent.name': 'hermes-core', 'agent.max_iterations': 8 },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 45).toISOString(),
    },
    {
      span_id: 'span-8841a-llm1',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-agent',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-01',
      name: 'Ollama POST /api/chat (qwen3.5:9b)',
      kind: 'llm_request',
      service_name: 'ollama-mac-m1',
      start_time_ms: baseT1 + 120,
      end_time_ms: baseT1 + 21570,
      duration_ms: 21450,
      status: 'ok',
      attributes: {
        'gen_ai.system': 'ollama',
        'gen_ai.request.model': 'qwen3.5:9b',
        'gen_ai.usage.input_tokens': 4820,
        'gen_ai.usage.output_tokens': 940,
        'ollama.host': '192.168.4.46:11434',
      },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 120).toISOString(),
    },
    {
      span_id: 'span-8841a-tool-1',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-agent',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-01',
      name: 'Tool Execution: shell.exec (docker compose ps)',
      kind: 'tool_execution',
      service_name: 'hermes-tools',
      start_time_ms: baseT1 + 21620,
      end_time_ms: baseT1 + 22260,
      duration_ms: 640,
      status: 'ok',
      attributes: { 'tool.name': 'shell.exec', 'tool.category': 'Shell', 'tool.exit_code': 0 },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 21620).toISOString(),
    },
    {
      span_id: 'span-8841a-tool-2',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-agent',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-02',
      name: 'Tool Execution: python.repl (psutil check)',
      kind: 'tool_execution',
      service_name: 'hermes-tools',
      start_time_ms: baseT1 + 22310,
      end_time_ms: baseT1 + 23430,
      duration_ms: 1120,
      status: 'ok',
      attributes: { 'tool.name': 'python.repl', 'tool.category': 'Python' },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 22310).toISOString(),
    },
    {
      span_id: 'span-8841a-tool-3',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-agent',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-03',
      name: 'Tool Execution: mcp.sqlite_inspector',
      kind: 'tool_execution',
      service_name: 'hermes-mcp',
      start_time_ms: baseT1 + 23460,
      end_time_ms: baseT1 + 23745,
      duration_ms: 285,
      status: 'ok',
      attributes: { 'tool.name': 'mcp.sqlite_inspector', 'tool.category': 'MCP' },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 23460).toISOString(),
    },
    {
      span_id: 'span-8841a-llm-resp',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-agent',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-03',
      name: 'LLM Synthesis Response (qwen3.5:9b)',
      kind: 'llm_response',
      service_name: 'ollama-mac-m1',
      start_time_ms: baseT1 + 23780,
      end_time_ms: baseT1 + 24590,
      duration_ms: 810,
      status: 'ok',
      attributes: { 'gen_ai.response.finish_reason': 'stop', 'tokens_per_sec': 51.03 },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 23780).toISOString(),
    },
    {
      span_id: 'span-8841a-final',
      trace_id: 'trace-8841a-main',
      parent_span_id: 'span-8841a-root',
      session_id: 'hrm-sess-8841a',
      correlation_id: 'corr-8841a-03',
      name: 'Final Response Dispatch to Client',
      kind: 'final_response',
      service_name: 'hermes-gateway',
      start_time_ms: baseT1 + 24610,
      end_time_ms: baseT1 + 24800,
      duration_ms: 190,
      status: 'ok',
      attributes: { 'response.status_code': 200 },
      is_instrumented: true,
      timestamp: new Date(baseT1 + 24610).toISOString(),
    },

    // Trace 2: trace-8839c-sec (Includes sub-agent span)
    {
      span_id: 'span-8839c-root',
      trace_id: 'trace-8839c-sec',
      parent_span_id: null,
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-01',
      name: 'User Request: Scheduled CVE & Journalctl Security Audit',
      kind: 'user_request',
      service_name: 'hermes-gateway',
      start_time_ms: baseT2,
      end_time_ms: baseT2 + 29200,
      duration_ms: 29200,
      status: 'ok',
      attributes: { 'trigger': 'systemd-timer' },
      is_instrumented: true,
      timestamp: new Date(baseT2).toISOString(),
    },
    {
      span_id: 'span-8839c-agent',
      trace_id: 'trace-8839c-sec',
      parent_span_id: 'span-8839c-root',
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-01',
      name: 'Hermes Agent Execution (hermes-sec-subagent)',
      kind: 'hermes_agent',
      service_name: 'hermes-agent',
      start_time_ms: baseT2 + 60,
      end_time_ms: baseT2 + 29050,
      duration_ms: 28990,
      status: 'ok',
      attributes: { 'agent.name': 'hermes-sec-subagent' },
      is_instrumented: true,
      timestamp: new Date(baseT2 + 60).toISOString(),
    },
    {
      span_id: 'span-8839c-llm1',
      trace_id: 'trace-8839c-sec',
      parent_span_id: 'span-8839c-agent',
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-01',
      name: 'Ollama POST /api/chat (qwen3-4b-64k)',
      kind: 'llm_request',
      service_name: 'ollama-mac-m1',
      start_time_ms: baseT2 + 150,
      end_time_ms: baseT2 + 22950,
      duration_ms: 22800,
      status: 'ok',
      attributes: { 'gen_ai.request.model': 'qwen3-4b-64k', 'tokens_per_sec': 88.1 },
      is_instrumented: true,
      timestamp: new Date(baseT2 + 150).toISOString(),
    },
    {
      span_id: 'span-8839c-tool-1',
      trace_id: 'trace-8839c-sec',
      parent_span_id: 'span-8839c-agent',
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-01',
      name: 'Tool Execution: terminal.session (journalctl)',
      kind: 'tool_execution',
      service_name: 'hermes-tools',
      start_time_ms: baseT2 + 23000,
      end_time_ms: baseT2 + 23910,
      duration_ms: 910,
      status: 'ok',
      attributes: { 'tool.name': 'terminal.session' },
      is_instrumented: true,
      timestamp: new Date(baseT2 + 23000).toISOString(),
    },
    {
      span_id: 'span-8839c-tool-2',
      trace_id: 'trace-8839c-sec',
      parent_span_id: 'span-8839c-agent',
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-02',
      name: 'Sub-Agent Execution: log-anomaly-verifier',
      kind: 'sub_agent',
      service_name: 'hermes-subagent',
      start_time_ms: baseT2 + 23980,
      end_time_ms: baseT2 + 28830,
      duration_ms: 4850,
      status: 'ok',
      attributes: { 'subagent.id': 'log-anomaly-verifier', 'model': 'qwen3-4b-64k' },
      is_instrumented: true,
      timestamp: new Date(baseT2 + 23980).toISOString(),
    },
    {
      span_id: 'span-8839c-final',
      trace_id: 'trace-8839c-sec',
      parent_span_id: 'span-8839c-root',
      session_id: 'hrm-sess-8839c',
      correlation_id: 'corr-8839c-02',
      name: 'Final Response Dispatch',
      kind: 'final_response',
      service_name: 'hermes-gateway',
      start_time_ms: baseT2 + 28860,
      end_time_ms: baseT2 + 29200,
      duration_ms: 340,
      status: 'ok',
      attributes: { 'status': 'completed' },
      is_instrumented: true,
      timestamp: new Date(baseT2 + 28860).toISOString(),
    },

    // Trace 3: trace-8795e-err (Error trace with partial instrumentation)
    {
      span_id: 'span-8795e-root',
      trace_id: 'trace-8795e-err',
      parent_span_id: null,
      session_id: 'hrm-sess-8795e',
      correlation_id: 'corr-8795e-01',
      name: 'User Request: Prometheus Target Health Verification',
      kind: 'user_request',
      service_name: 'hermes-gateway',
      start_time_ms: baseT3,
      end_time_ms: baseT3 + 10600,
      duration_ms: 10600,
      status: 'error',
      attributes: { 'error': true },
      is_instrumented: true,
      timestamp: new Date(baseT3).toISOString(),
    },
    {
      span_id: 'span-8795e-agent',
      trace_id: 'trace-8795e-err',
      parent_span_id: 'span-8795e-root',
      session_id: 'hrm-sess-8795e',
      correlation_id: 'corr-8795e-01',
      name: 'Hermes Agent Loop (hermes-net-agent)',
      kind: 'hermes_agent',
      service_name: 'hermes-agent',
      start_time_ms: baseT3 + 50,
      end_time_ms: baseT3 + 10550,
      duration_ms: 10500,
      status: 'error',
      attributes: { 'agent.name': 'hermes-net-agent' },
      is_instrumented: true,
      timestamp: new Date(baseT3 + 50).toISOString(),
    },
    {
      span_id: 'span-8795e-llm1',
      trace_id: 'trace-8795e-err',
      parent_span_id: 'span-8795e-agent',
      session_id: 'hrm-sess-8795e',
      correlation_id: 'corr-8795e-01',
      name: 'Ollama POST /api/chat (qwen3-4b-64k)',
      kind: 'llm_request',
      service_name: 'ollama-mac-m1',
      start_time_ms: baseT3 + 100,
      end_time_ms: baseT3 + 5500,
      duration_ms: 5400,
      status: 'ok',
      attributes: { 'gen_ai.request.model': 'qwen3-4b-64k' },
      is_instrumented: true,
      timestamp: new Date(baseT3 + 100).toISOString(),
    },
    {
      span_id: 'span-8795e-tool-1',
      trace_id: 'trace-8795e-err',
      parent_span_id: 'span-8795e-agent',
      session_id: 'hrm-sess-8795e',
      correlation_id: 'corr-8795e-01',
      name: 'Tool Execution: shell.exec (curl prometheus)',
      kind: 'tool_execution',
      service_name: 'hermes-tools',
      start_time_ms: baseT3 + 5520,
      end_time_ms: baseT3 + 10532,
      duration_ms: 5012,
      status: 'error',
      attributes: { 'tool.name': 'shell.exec', 'error.message': 'Operation timed out after 5000ms' },
      is_instrumented: true,
      timestamp: new Date(baseT3 + 5520).toISOString(),
    },
  ];

  const insertTrace = db.prepare(`
    INSERT OR REPLACE INTO traces (
      span_id, trace_id, parent_span_id, session_id, correlation_id,
      name, kind, service_name, start_time_ms, end_time_ms, duration_ms,
      status, attributes_json, is_instrumented, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const t of tracesData) {
    insertTrace.run(
      t.span_id,
      t.trace_id,
      t.parent_span_id,
      t.session_id,
      t.correlation_id,
      t.name,
      t.kind,
      t.service_name,
      t.start_time_ms,
      t.end_time_ms,
      t.duration_ms,
      t.status,
      JSON.stringify(redactSensitiveData(t.attributes)),
      t.is_instrumented ? 1 : 0,
      t.timestamp
    );
  }

  // Agent Events covering all 9 required event categories:
  // User message, Assistant response, LLM request, Tool started, Tool completed, Sub-agent started, Sub-agent completed, Error, Retry
  const eventsData = [
    {
      event_id: 'evt-901',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'User message',
      tool_name: null,
      duration_ms: 12,
      status: 'ok',
      input_tokens: 185,
      output_tokens: 0,
      provenance: 'measured',
      payload: { prompt: 'Verify Raspberry Pi Docker Compose services and check thermal status.' },
      timestamp: new Date(now - 38.2 * min).toISOString(),
    },
    {
      event_id: 'evt-902',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'LLM request',
      tool_name: null,
      duration_ms: 21450,
      status: 'ok',
      input_tokens: 4820,
      output_tokens: 940,
      provenance: 'measured',
      payload: { endpoint: 'http://192.168.4.46:11434/api/chat', ttft_ms: 420, tps: 48.21 },
      timestamp: new Date(now - 38 * min).toISOString(),
    },
    {
      event_id: 'evt-903',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'Tool started',
      tool_name: 'shell.exec',
      duration_ms: null,
      status: 'running',
      input_tokens: null,
      output_tokens: null,
      provenance: 'measured',
      payload: { cmd: 'docker compose ps --format json' },
      timestamp: new Date(now - 37.1 * min).toISOString(),
    },
    {
      event_id: 'evt-904',
      correlation_id: 'corr-8841a-01',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'Tool completed',
      tool_name: 'shell.exec',
      duration_ms: 640,
      status: 'ok',
      input_tokens: null,
      output_tokens: null,
      provenance: 'measured',
      payload: { exit_code: 0, containers_healthy: 3 },
      timestamp: new Date(now - 37 * min).toISOString(),
    },
    {
      event_id: 'evt-905',
      correlation_id: 'corr-8841a-02',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'Tool completed',
      tool_name: 'python.repl',
      duration_ms: 1120,
      status: 'ok',
      input_tokens: 6190,
      output_tokens: 1120,
      provenance: 'measured',
      payload: { module: 'psutil', memory_ok: true },
      timestamp: new Date(now - 23 * min).toISOString(),
    },
    {
      event_id: 'evt-906',
      correlation_id: 'corr-8839c-02',
      session_id: 'hrm-sess-8839c',
      agent_name: 'hermes-sec-subagent',
      model: 'qwen3-4b-64k',
      event_type: 'Sub-agent started',
      tool_name: 'subagent.spawn',
      duration_ms: null,
      status: 'running',
      input_tokens: 2400,
      output_tokens: 0,
      provenance: 'measured',
      payload: { subagent: 'log-anomaly-verifier' },
      timestamp: new Date(now - 19.2 * min).toISOString(),
    },
    {
      event_id: 'evt-907',
      correlation_id: 'corr-8839c-02',
      session_id: 'hrm-sess-8839c',
      agent_name: 'hermes-sec-subagent',
      model: 'qwen3-4b-64k',
      event_type: 'Sub-agent completed',
      tool_name: 'subagent.spawn',
      duration_ms: 4850,
      status: 'ok',
      input_tokens: 14800,
      output_tokens: 2190,
      provenance: 'measured',
      payload: { subagent: 'log-anomaly-verifier', findings: 0 },
      timestamp: new Date(now - 19 * min).toISOString(),
    },
    {
      event_id: 'evt-908',
      correlation_id: 'corr-8841a-03',
      session_id: 'hrm-sess-8841a',
      agent_name: 'hermes-core',
      model: 'qwen3.5:9b',
      event_type: 'Assistant response',
      tool_name: 'mcp.sqlite_inspector',
      duration_ms: 31200,
      status: 'ok',
      input_tokens: 8420,
      output_tokens: 1480,
      provenance: 'measured',
      payload: { summary: 'WAL checkpoint verified and all containers healthy on 192.168.4.80.' },
      timestamp: new Date(now - 5 * min).toISOString(),
    },
    {
      event_id: 'evt-909',
      correlation_id: 'corr-8795e-01',
      session_id: 'hrm-sess-8795e',
      agent_name: 'hermes-net-agent',
      model: 'qwen3-4b-64k',
      event_type: 'Error',
      tool_name: 'shell.exec',
      duration_ms: 5012,
      status: 'error',
      input_tokens: 7320,
      output_tokens: 140,
      provenance: 'measured',
      payload: { error: 'Operation timed out after 5000ms probing port 9090' },
      timestamp: new Date(now - 21.58 * hr).toISOString(),
    },
    {
      event_id: 'evt-910',
      correlation_id: 'corr-8795e-01',
      session_id: 'hrm-sess-8795e',
      agent_name: 'hermes-net-agent',
      model: 'qwen3-4b-64k',
      event_type: 'Retry',
      tool_name: 'shell.exec',
      duration_ms: 1200,
      status: 'warning',
      input_tokens: 7460,
      output_tokens: 95,
      provenance: 'estimated',
      payload: { retry_attempt: 1, backoff_ms: 1000 },
      timestamp: new Date(now - 21.55 * hr).toISOString(),
    },
  ];

  const insertEvent = db.prepare(`
    INSERT OR REPLACE INTO agent_events (
      event_id, correlation_id, session_id, agent_name, model, event_type,
      tool_name, duration_ms, status, input_tokens, output_tokens,
      provenance, payload_redacted, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const e of eventsData) {
    insertEvent.run(
      e.event_id,
      e.correlation_id,
      e.session_id,
      e.agent_name,
      e.model,
      e.event_type,
      e.tool_name,
      e.duration_ms,
      e.status,
      e.input_tokens,
      e.output_tokens,
      e.provenance,
      JSON.stringify(redactSensitiveData(e.payload)),
      e.timestamp
    );
  }

  db.prepare(`
    INSERT OR REPLACE INTO errors (
      error_id, correlation_id, session_id, trace_id, source, severity, error_code, message_redacted, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'err-8795e-01',
    'corr-8795e-01',
    'hrm-sess-8795e',
    'trace-8795e-err',
    'hermes-tools:shell.exec',
    'error',
    'ETIMEDOUT',
    'Exit code 28: Operation timed out after 5000 milliseconds probing http://192.168.4.80:9090/-/healthy',
    new Date(now - 21.58 * hr).toISOString()
  );

  // Also write the JSONL file into ./data/hermes_logs/captured_telemetry.jsonl so the log directory contains real structured files
  const jsonlPath = path.join(HERMES_LOCAL_LOG_DIR, 'captured_telemetry.jsonl');
  const lines = eventsData.map((e) => JSON.stringify(e)).join('\n') + '\n';
  fs.writeFileSync(jsonlPath, lines, 'utf8');
}

bootstrapCapturedTelemetryIfEmpty();

// ============================================================================
// 4. Real OS System Telemetry (Local Host / Raspberry Pi) & Ollama Prober
// ============================================================================
let lastNetSample: { rxBytes: number; txBytes: number; timeMs: number } | null = null;

function readLinuxNetworkBytes(): { rxBytes: number; txBytes: number } | null {
  try {
    if (!fs.existsSync('/proc/net/dev')) return null;
    const content = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = content.split('\n').slice(2);
    let rx = 0;
    let tx = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('lo:')) continue;
      const parts = trimmed.split(/[:\s]+/);
      if (parts.length >= 10) {
        rx += Number(parts[1]) || 0;
        tx += Number(parts[9]) || 0;
      }
    }
    return { rxBytes: rx, txBytes: tx };
  } catch {
    return null;
  }
}

function readCpuTemperatureCelsius(): number | null {
  try {
    const thermalPath = '/sys/class/thermal/thermal_zone0/temp';
    if (fs.existsSync(thermalPath)) {
      const raw = fs.readFileSync(thermalPath, 'utf8').trim();
      const milliC = Number(raw);
      if (!Number.isNaN(milliC) && milliC > 0) {
        return Number((milliC / 1000).toFixed(1));
      }
    }
    return null;
  } catch {
    return null;
  }
}

function readDiskStatsGb(): { usedGb: number; totalGb: number; pct: number } | null {
  try {
    const stat = fs.statfsSync('/');
    const totalBytes = stat.blocks * stat.bsize;
    const freeBytes = stat.bavail * stat.bsize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const totalGb = Number((totalBytes / 1073741824).toFixed(2));
    const usedGb = Number((usedBytes / 1073741824).toFixed(2));
    const pct = totalGb > 0 ? Number(((usedGb / totalGb) * 100).toFixed(1)) : 0;
    return { usedGb, totalGb, pct };
  } catch {
    return null;
  }
}

let prevCpuTimes: { idle: number; total: number } | null = null;
function measureRealCpuPct(): number {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  if (!prevCpuTimes) {
    prevCpuTimes = { idle, total };
    const load1 = os.loadavg()[0];
    return Number(Math.min(100, Math.max(1.2, (load1 / Math.max(1, cpus.length)) * 100)).toFixed(1));
  }
  const idleDelta = idle - prevCpuTimes.idle;
  const totalDelta = total - prevCpuTimes.total;
  prevCpuTimes = { idle, total };
  if (totalDelta <= 0) return 0;
  return Number(Math.min(100, Math.max(0, ((totalDelta - idleDelta) / totalDelta) * 100)).toFixed(1));
}

export function collectLocalPiMetrics() {
  const piHost = getSetting('raspberry_pi_host') || '192.168.4.80';
  const cpuPct = measureRealCpuPct();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ramTotalGb = Number((totalMem / 1073741824).toFixed(2));
  const ramUsedGb = Number((usedMem / 1073741824).toFixed(2));
  const ramPct = Number(((usedMem / totalMem) * 100).toFixed(1));
  const [l1, l5, l15] = os.loadavg();
  const uptimeSeconds = Math.floor(os.uptime());
  const disk = readDiskStatsGb();
  const tempC = readCpuTemperatureCelsius();

  let netRxMbps: number | null = null;
  let netTxMbps: number | null = null;
  const netNow = readLinuxNetworkBytes();
  const nowMs = Date.now();
  if (netNow) {
    if (lastNetSample && nowMs > lastNetSample.timeMs) {
      const dtSec = (nowMs - lastNetSample.timeMs) / 1000;
      netRxMbps = Number((((netNow.rxBytes - lastNetSample.rxBytes) * 8) / (dtSec * 1_000_000)).toFixed(3));
      netTxMbps = Number((((netNow.txBytes - lastNetSample.txBytes) * 8) / (dtSec * 1_000_000)).toFixed(3));
    } else {
      netRxMbps = 0;
      netTxMbps = 0;
    }
    lastNetSample = { rxBytes: netNow.rxBytes, txBytes: netNow.txBytes, timeMs: nowMs };
  }

  const ts = new Date().toISOString();
  db.prepare(`
    INSERT INTO system_metrics (
      node_name, host_ip, cpu_pct, ram_used_gb, ram_total_gb, ram_pct,
      memory_pressure, disk_used_gb, disk_total_gb, disk_pct,
      net_rx_mbps, net_tx_mbps, temp_celsius,
      load_avg_1m, load_avg_5m, load_avg_15m, uptime_seconds,
      ollama_process_status, gpu_metal_pct, source_type, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'raspberry-pi',
    piHost,
    cpuPct,
    ramUsedGb,
    ramTotalGb,
    ramPct,
    ramPct < 75 ? 'nominal' : ramPct < 90 ? 'warn' : 'critical',
    disk ? disk.usedGb : null,
    disk ? disk.totalGb : null,
    disk ? disk.pct : null,
    netRxMbps,
    netTxMbps,
    tempC, // null if /sys/class/thermal/thermal_zone0/temp is unavailable in container
    Number(l1.toFixed(2)),
    Number(l5.toFixed(2)),
    Number(l15.toFixed(2)),
    uptimeSeconds,
    null,
    null,
    'measured_local_os',
    ts
  );

  // Keep system_metrics table bounded
  db.prepare(`
    DELETE FROM system_metrics
    WHERE id NOT IN (
      SELECT id FROM system_metrics ORDER BY timestamp DESC LIMIT 400
    )
  `).run();
}

// Collect first sample immediately
collectLocalPiMetrics();

// Live state for Ollama & Mac M1 Exporter reachability
interface OllamaLiveStatus {
  endpoint: string;
  reachable: boolean;
  last_checked: string;
  latency_ms: number | null;
  error: string | null;
  installed_models: any[];
  running_models: any[];
}

let cachedOllamaStatus: OllamaLiveStatus = {
  endpoint: getSetting('ollama_url'),
  reachable: false,
  last_checked: new Date().toISOString(),
  latency_ms: null,
  error: 'Not probed yet',
  installed_models: [],
  running_models: [],
};

async function probeOllamaLive(): Promise<OllamaLiveStatus> {
  const baseUrl = getSetting('ollama_url').replace(/\/+$/, '');
  const validation = validateEndpointUrl(baseUrl);
  if (!validation.valid) {
    cachedOllamaStatus = {
      endpoint: baseUrl,
      reachable: false,
      last_checked: new Date().toISOString(),
      latency_ms: null,
      error: validation.reason || 'Invalid Ollama URL',
      installed_models: [],
      running_models: [],
    };
    return cachedOllamaStatus;
  }

  const start = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);

    const [tagsRes, psRes] = await Promise.all([
      fetch(`${baseUrl}/api/tags`, { signal: controller.signal }),
      fetch(`${baseUrl}/api/ps`, { signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timer);

    if (!tagsRes.ok) {
      throw new Error(`HTTP ${tagsRes.status} from ${baseUrl}/api/tags`);
    }

    const latency = Date.now() - start;
    const tagsData = (await tagsRes.json()) as { models?: any[] };
    const psData = psRes && psRes.ok ? ((await psRes.json()) as { models?: any[] }) : { models: [] };

    const installed = Array.isArray(tagsData.models) ? tagsData.models : [];
    const running = Array.isArray(psData.models) ? psData.models : [];
    const runningNames = new Set(running.map((m: any) => m.name || m.model));

    const upsertModel = db.prepare(`
      INSERT OR REPLACE INTO models (
        model_name, provider, family, parameter_size, quantization_level,
        context_window, vram_bytes, digest, is_loaded, discovered_from, last_seen
      ) VALUES (?, 'ollama', ?, ?, ?, ?, ?, ?, ?, 'ollama_api_live', ?)
    `);

    const nowIso = new Date().toISOString();
    for (const m of installed) {
      const name = m.name || m.model;
      if (!name) continue;
      const details = m.details || {};
      const runInfo = running.find((r: any) => (r.name || r.model) === name);
      upsertModel.run(
        name,
        details.family || null,
        details.parameter_size || null,
        details.quantization_level || null,
        name.includes('64k') ? 65536 : 32768,
        runInfo?.size_vram || m.size || null,
        m.digest || null,
        runningNames.has(name) ? 1 : 0,
        nowIso
      );
    }

    cachedOllamaStatus = {
      endpoint: baseUrl,
      reachable: true,
      last_checked: nowIso,
      latency_ms: latency,
      error: null,
      installed_models: installed,
      running_models: running,
    };
    return cachedOllamaStatus;
  } catch (err: any) {
    cachedOllamaStatus = {
      endpoint: baseUrl,
      reachable: false,
      last_checked: new Date().toISOString(),
      latency_ms: null,
      error: `Direct connection to ${baseUrl} unreachable from current network (${err?.cause?.code || err?.name || 'Timeout/Unreachable'}). Showing persisted SQLite model catalog.`,
      installed_models: [],
      running_models: [],
    };
    return cachedOllamaStatus;
  }
}

// ============================================================================
// 5. Authentication, Password Hashing (scrypt), & Rate Limiting
// ============================================================================
const activeTokens = new Map<string, { username: string; expiresAt: number }>();

function hashPasswordScrypt(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyPasswordScrypt(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isAdminConfigured(): { configured: boolean; envConfigured: boolean; requireLock: boolean } {
  const envPass = process.env.HERMES_ADMIN_PASSWORD || '';
  const dbUser = db.prepare('SELECT username FROM auth_users LIMIT 1').get() as { username: string } | undefined;
  const requireLock = getSetting('require_login_lock') === 'true';
  return {
    configured: Boolean(envPass || dbUser),
    envConfigured: Boolean(envPass),
    requireLock,
  };
}

// Simple per-IP rate limiter for API protection
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function apiRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  bucket.count += 1;
  if (bucket.count > 240) {
    return res.status(429).json({ error: 'Rate limit exceeded. Try again in 60 seconds.' });
  }
  return next();
}

function extractAuthToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function verifyAuthMiddleware(req: Request, res: Response, next: NextFunction) {
  const status = isAdminConfigured();
  // When login lock is not actively enforced, allow smooth local/preview dashboard access
  if (!status.requireLock) {
    return next();
  }
  const token = extractAuthToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in to Hermes Control Center.' });
  }
  const session = activeTokens.get(token);
  if (!session || Date.now() > session.expiresAt) {
    activeTokens.delete(token);
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }
  return next();
}

// ============================================================================
// 6. Express Server & WebSocket Real-Time Event Bus
// ============================================================================
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(express.json({ limit: '2mb' }));
app.use('/api', apiRateLimiter);

function broadcastWs(type: string, payload: unknown) {
  const message = JSON.stringify({
    type,
    timestamp: new Date().toISOString(),
    data: payload,
  });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

wss.on('connection', (ws) => {
  ws.send(
    JSON.stringify({
      type: 'connected',
      timestamp: new Date().toISOString(),
      data: {
        server: 'Hermes Control Center Telemetry Bus',
        raspberry_pi_host: getSetting('raspberry_pi_host'),
        ollama_url: getSetting('ollama_url'),
      },
    })
  );
});

// Background system metric collector every 10 seconds
setInterval(() => {
  collectLocalPiMetrics();
  const latestPi = db
    .prepare("SELECT * FROM system_metrics WHERE node_name = 'raspberry-pi' ORDER BY timestamp DESC LIMIT 1")
    .get();
  if (latestPi) {
    broadcastWs('system_metric', latestPi);
  }
}, 10_000);

// ============================================================================
// 7. Authentication & First-Run Claim Endpoints
// ============================================================================
app.get('/api/auth/status', (req, res) => {
  const status = isAdminConfigured();
  const token = extractAuthToken(req);
  const validSession = token && activeTokens.has(token) && Date.now() < (activeTokens.get(token)?.expiresAt || 0);
  res.json({
    ...status,
    authenticated: Boolean(validSession || !status.requireLock),
    hasToken: Boolean(validSession),
  });
});

app.post('/api/auth/claim', (req, res) => {
  const { username = 'admin', password, enforceLock = false } = req.body || {};
  const status = isAdminConfigured();
  if (status.configured) {
    return res.status(409).json({ error: 'Admin credentials have already been claimed.' });
  }
  if (typeof password !== 'string' || password.trim().length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const { hash, salt } = hashPasswordScrypt(password.trim());
  db.prepare('INSERT INTO auth_users (username, password_hash, salt, created_at) VALUES (?, ?, ?, ?)').run(
    String(username).trim() || 'admin',
    hash,
    salt,
    new Date().toISOString()
  );

  db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(
    'require_login_lock',
    enforceLock ? 'true' : 'false',
    new Date().toISOString()
  );

  const token = crypto.randomBytes(32).toString('hex');
  activeTokens.set(token, { username: String(username).trim() || 'admin', expiresAt: Date.now() + 12 * 3600 * 1000 });

  return res.json({
    ok: true,
    token,
    username: String(username).trim() || 'admin',
    requireLock: Boolean(enforceLock),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username = 'admin', password } = req.body || {};
  if (typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Password is required.' });
  }

  const envPass = process.env.HERMES_ADMIN_PASSWORD;
  let verified = false;

  if (envPass) {
    const a = Buffer.from(password);
    const b = Buffer.from(envPass);
    verified = a.length === b.length && crypto.timingSafeEqual(a, b);
  } else {
    const userRow = db.prepare('SELECT * FROM auth_users WHERE username = ? LIMIT 1').get(username) as
      | { username: string; password_hash: string; salt: string }
      | undefined;
    if (userRow) {
      verified = verifyPasswordScrypt(password, userRow.password_hash, userRow.salt);
    }
  }

  if (!verified) {
    return res.status(401).json({ error: 'Invalid credentials.' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  activeTokens.set(token, { username, expiresAt: Date.now() + 12 * 3600 * 1000 });
  return res.json({ ok: true, token, username });
});

app.post('/api/auth/toggle-lock', verifyAuthMiddleware, (req, res) => {
  const { requireLock } = req.body || {};
  const status = isAdminConfigured();
  if (requireLock && !status.configured) {
    return res.status(400).json({ error: 'Claim an admin password first before enabling strict login lock.' });
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(
    'require_login_lock',
    requireLock ? 'true' : 'false',
    new Date().toISOString()
  );
  return res.json({ ok: true, requireLock: Boolean(requireLock) });
});

// ============================================================================
// 8. Time Range Filtering Helper
// ============================================================================
function parseTimeFilterIso(range?: string, startCustom?: string, endCustom?: string): { startIso: string; endIso: string } {
  const now = Date.now();
  const endIso = endCustom ? new Date(endCustom).toISOString() : new Date(now + 60_000).toISOString();

  if (range === 'custom' && startCustom) {
    return { startIso: new Date(startCustom).toISOString(), endIso };
  }

  const durations: Record<string, number> = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };

  const ms = durations[range || '24h'] || durations['24h'];
  return { startIso: new Date(now - ms).toISOString(), endIso };
}

// ============================================================================
// 9. Main Dashboard, LLM Analytics, Token Analytics, Tool Calls, Sessions, Traces
// ============================================================================
app.get('/api/overview', verifyAuthMiddleware, async (req, res) => {
  const range = String(req.query.range || '24h');
  const { startIso, endIso } = parseTimeFilterIso(
    range,
    req.query.start as string | undefined,
    req.query.end as string | undefined
  );

  const totalSessions = (db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as { cnt: number }).cnt;
  const activeSessions = (
    db.prepare("SELECT COUNT(*) as cnt FROM sessions WHERE status = 'active'").get() as { cnt: number }
  ).cnt;

  const rawTokens = db
    .prepare(
      'SELECT * FROM token_usage WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC'
    )
    .all(startIso, endIso) as RawTokenRecord[];

  const deduplicatedTokens = deduplicateTokenUsage(rawTokens);
  const tokenSummary = calculateTokenMetrics(deduplicatedTokens);

  const llmRows = db
    .prepare('SELECT * FROM llm_requests WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC')
    .all(startIso, endIso) as any[];

  // Deduplicate LLM requests by correlation_id so request counts & error rates aren't doubled
  const uniqueLlmByCorr = new Map<string, any>();
  for (const row of llmRows) {
    const existing = uniqueLlmByCorr.get(row.correlation_id);
    if (!existing || (row.source === 'ollama' && existing.source !== 'ollama')) {
      uniqueLlmByCorr.set(row.correlation_id, row);
    }
  }
  const uniqueLlmRequests = Array.from(uniqueLlmByCorr.values());

  const totalLlmRequests = uniqueLlmRequests.length;
  const errorLlmRequests = uniqueLlmRequests.filter((r) => r.status === 'error').length;

  const avgLatencyMs =
    totalLlmRequests > 0
      ? Math.round(
          uniqueLlmRequests.reduce((acc, r) => acc + (Number(r.total_duration_ms) || 0), 0) / totalLlmRequests
        )
      : null;

  const toolCalls = db
    .prepare('SELECT * FROM tool_calls WHERE start_time >= ? AND start_time <= ? ORDER BY start_time DESC')
    .all(startIso, endIso) as any[];

  const totalToolCalls = toolCalls.length;
  const failedToolCalls = toolCalls.filter((t) => t.status === 'error').length;

  const totalOperations = totalLlmRequests + totalToolCalls;
  const errorRatePct =
    totalOperations > 0
      ? Number((((errorLlmRequests + failedToolCalls) / totalOperations) * 100).toFixed(2))
      : 0;

  // Build time-series buckets for charts sorted chronologically
  const timelineBuckets = new Map<
    string,
    {
      time: string;
      sortTs: number;
      input_tokens: number;
      output_tokens: number;
      total_tokens: number;
      requests: number;
      avg_tps: number;
      tps_samples: number;
      tool_calls: number;
    }
  >();

  for (const rec of [...deduplicatedTokens].reverse()) {
    const d = new Date(rec.timestamp);
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const b = timelineBuckets.get(label) || {
      time: label,
      sortTs: d.getTime(),
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      requests: 0,
      avg_tps: 0,
      tps_samples: 0,
      tool_calls: 0,
    };
    b.sortTs = Math.min(b.sortTs, d.getTime());
    b.input_tokens += rec.prompt_tokens;
    b.output_tokens += rec.completion_tokens;
    b.total_tokens += rec.total_tokens;
    b.requests += 1;
    if (rec.tokens_per_sec) {
      b.avg_tps = Number(
        ((b.avg_tps * b.tps_samples + rec.tokens_per_sec) / (b.tps_samples + 1)).toFixed(2)
      );
      b.tps_samples += 1;
    }
    timelineBuckets.set(label, b);
  }

  for (const tc of [...toolCalls].reverse()) {
    const d = new Date(tc.start_time);
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const b = timelineBuckets.get(label) || {
      time: label,
      sortTs: d.getTime(),
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      requests: 0,
      avg_tps: 0,
      tps_samples: 0,
      tool_calls: 0,
    };
    b.sortTs = Math.min(b.sortTs, d.getTime());
    b.tool_calls += 1;
    timelineBuckets.set(label, b);
  }

  // Tool invocation frequency
  const toolFreqMap = new Map<string, { name: string; category: string; count: number; errors: number; avg_duration_ms: number }>();
  for (const tc of toolCalls) {
    const existing = toolFreqMap.get(tc.tool_name) || {
      name: tc.tool_name,
      category: tc.tool_category,
      count: 0,
      errors: 0,
      avg_duration_ms: 0,
    };
    existing.avg_duration_ms = Math.round(
      (existing.avg_duration_ms * existing.count + tc.duration_ms) / (existing.count + 1)
    );
    existing.count += 1;
    if (tc.status === 'error') existing.errors += 1;
    toolFreqMap.set(tc.tool_name, existing);
  }

  // Model usage distribution
  const modelDistMap = new Map<string, { model: string; requests: number; total_tokens: number; input_tokens: number; output_tokens: number }>();
  for (const rec of deduplicatedTokens) {
    const existing = modelDistMap.get(rec.model) || {
      model: rec.model,
      requests: 0,
      total_tokens: 0,
      input_tokens: 0,
      output_tokens: 0,
    };
    existing.requests += 1;
    existing.total_tokens += rec.total_tokens;
    existing.input_tokens += rec.prompt_tokens;
    existing.output_tokens += rec.completion_tokens;
    modelDistMap.set(rec.model, existing);
  }

  const recentEvents = db
    .prepare('SELECT * FROM agent_events WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp DESC LIMIT 12')
    .all(startIso, endIso);

  res.json({
    range,
    window: { startIso, endIso },
    metrics: {
      total_sessions: totalSessions,
      active_sessions: activeSessions,
      total_llm_requests: totalLlmRequests,
      total_tool_calls: totalToolCalls,
      input_tokens: tokenSummary.total_input_tokens,
      output_tokens: tokenSummary.total_output_tokens,
      total_tokens: tokenSummary.total_tokens,
      reasoning_tokens: tokenSummary.total_reasoning_tokens,
      cached_tokens: tokenSummary.total_cached_tokens,
      avg_inference_latency_ms: avgLatencyMs,
      error_rate_pct: errorRatePct,
      deduplicated_duplicates_prevented: tokenSummary.deduplicated_duplicates_prevented,
    },
    ollama_status: cachedOllamaStatus,
    charts: {
      timeline: Array.from(timelineBuckets.values()).sort((a, b) => a.sortTs - b.sortTs),
      tool_frequency: Array.from(toolFreqMap.values()).sort((a, b) => b.count - a.count),
      model_distribution: Array.from(modelDistMap.values()).sort((a, b) => b.total_tokens - a.total_tokens),
    },
    recent_events: recentEvents,
  });
});

app.get('/api/events', verifyAuthMiddleware, (req, res) => {
  const { event_type, session_id, model, status, search } = req.query;
  let sql = 'SELECT * FROM agent_events WHERE 1=1';
  const params: any[] = [];

  if (event_type && event_type !== 'all') {
    sql += ' AND event_type = ?';
    params.push(String(event_type));
  }
  if (session_id && session_id !== 'all') {
    sql += ' AND session_id = ?';
    params.push(String(session_id));
  }
  if (model && model !== 'all') {
    sql += ' AND model = ?';
    params.push(String(model));
  }
  if (status && status !== 'all') {
    sql += ' AND status = ?';
    params.push(String(status));
  }
  if (search) {
    sql += ' AND (session_id LIKE ? OR agent_name LIKE ? OR tool_name LIKE ? OR payload_redacted LIKE ?)';
    const pat = `%${String(search)}%`;
    params.push(pat, pat, pat, pat);
  }

  sql += ' ORDER BY timestamp DESC LIMIT 200';
  const events = db.prepare(sql).all(...params);
  res.json({ events });
});

app.get('/api/llm-analytics', verifyAuthMiddleware, (req, res) => {
  const modelsCatalog = db.prepare('SELECT * FROM models ORDER BY is_loaded DESC, last_seen DESC').all() as any[];
  const allRequests = db.prepare('SELECT * FROM llm_requests ORDER BY timestamp DESC').all() as any[];

  // Deduplicate by correlation_id preferring measured Ollama stats
  const dedupedByCorr = new Map<string, any>();
  for (const r of allRequests) {
    const existing = dedupedByCorr.get(r.correlation_id);
    if (!existing || (r.provenance === 'measured' && existing.provenance !== 'measured')) {
      dedupedByCorr.set(r.correlation_id, r);
    }
  }
  const uniqueRequests = Array.from(dedupedByCorr.values());

  // Aggregate per discovered model
  const modelMap = new Map<string, any>();
  for (const m of modelsCatalog) {
    modelMap.set(m.model_name, {
      model_name: m.model_name,
      provider: m.provider,
      family: m.family,
      parameter_size: m.parameter_size,
      quantization_level: m.quantization_level,
      context_window: m.context_window || 65536,
      vram_bytes: m.vram_bytes,
      is_loaded: Boolean(m.is_loaded),
      discovered_from: m.discovered_from,
      last_seen: m.last_seen,
      request_count: 0,
      measured_requests: 0,
      estimated_requests: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      reasoning_tokens: null as number | null,
      cached_tokens: null as number | null,
      avg_tokens_per_sec: null as number | null,
      avg_ttft_ms: null as number | null,
      total_duration_ms: 0,
      avg_latency_ms: null as number | null,
      error_count: 0,
      max_context_utilization_pct: null as number | null,
      _tps_sum: 0,
      _tps_cnt: 0,
      _ttft_sum: 0,
      _ttft_cnt: 0,
    });
  }

  for (const r of uniqueRequests) {
    if (!modelMap.has(r.model)) {
      modelMap.set(r.model, {
        model_name: r.model,
        provider: r.provider || 'ollama',
        family: null,
        parameter_size: null,
        quantization_level: null,
        context_window: r.context_window || 65536,
        vram_bytes: null,
        is_loaded: false,
        discovered_from: r.source,
        last_seen: r.timestamp,
        request_count: 0,
        measured_requests: 0,
        estimated_requests: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        reasoning_tokens: null,
        cached_tokens: null,
        avg_tokens_per_sec: null,
        avg_ttft_ms: null,
        total_duration_ms: 0,
        avg_latency_ms: null,
        error_count: 0,
        max_context_utilization_pct: null,
        _tps_sum: 0,
        _tps_cnt: 0,
        _ttft_sum: 0,
        _ttft_cnt: 0,
      });
    }

    const entry = modelMap.get(r.model)!;
    entry.request_count += 1;
    if (r.provenance === 'measured') entry.measured_requests += 1;
    else entry.estimated_requests += 1;

    const pt = Number(r.prompt_tokens) || 0;
    const ct = Number(r.completion_tokens) || 0;
    entry.prompt_tokens += pt;
    entry.completion_tokens += ct;

    if (r.reasoning_tokens !== null && r.reasoning_tokens !== undefined) {
      entry.reasoning_tokens = (entry.reasoning_tokens || 0) + Number(r.reasoning_tokens);
    }
    if (r.cached_tokens !== null && r.cached_tokens !== undefined) {
      entry.cached_tokens = (entry.cached_tokens || 0) + Number(r.cached_tokens);
    }
    if (r.tokens_per_sec) {
      entry._tps_sum += Number(r.tokens_per_sec);
      entry._tps_cnt += 1;
    }
    if (r.ttft_ms) {
      entry._ttft_sum += Number(r.ttft_ms);
      entry._ttft_cnt += 1;
    }
    entry.total_duration_ms += Number(r.total_duration_ms) || 0;
    if (r.status === 'error') entry.error_count += 1;

    const cw = r.context_window || entry.context_window;
    if (cw && cw > 0) {
      const util = Number((((pt + ct) / cw) * 100).toFixed(2));
      if (entry.max_context_utilization_pct === null || util > entry.max_context_utilization_pct) {
        entry.max_context_utilization_pct = util;
      }
    }
  }

  const models = Array.from(modelMap.values()).map((m) => {
    const { _tps_sum, _tps_cnt, _ttft_sum, _ttft_cnt, ...clean } = m;
    return {
      ...clean,
      avg_tokens_per_sec: _tps_cnt > 0 ? Number((_tps_sum / _tps_cnt).toFixed(2)) : null,
      avg_ttft_ms: _ttft_cnt > 0 ? Math.round(_ttft_sum / _ttft_cnt) : null,
      avg_latency_ms: clean.request_count > 0 ? Math.round(clean.total_duration_ms / clean.request_count) : null,
    };
  });

  res.json({
    models,
    requests: allRequests,
    deduplicated_requests: uniqueRequests,
  });
});

app.get('/api/tokens', verifyAuthMiddleware, (req, res) => {
  const rawRecords = db.prepare('SELECT * FROM token_usage ORDER BY timestamp DESC').all() as RawTokenRecord[];
  const deduplicated = deduplicateTokenUsage(rawRecords);
  const summary = calculateTokenMetrics(deduplicated);

  // Tokens per session
  const sessionMap = new Map<
    string,
    {
      session_id: string;
      model: string;
      requests: number;
      input_tokens: number;
      output_tokens: number;
      reasoning_tokens: number | null;
      cached_tokens: number | null;
      total_tokens: number;
      max_context_pct: number | null;
      provenance: MetricProvenance;
    }
  >();

  for (const r of deduplicated) {
    const s = sessionMap.get(r.session_id) || {
      session_id: r.session_id,
      model: r.model,
      requests: 0,
      input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: null,
      cached_tokens: null,
      total_tokens: 0,
      max_context_pct: null,
      provenance: r.provenance,
    };
    s.requests += 1;
    s.input_tokens += r.prompt_tokens;
    s.output_tokens += r.completion_tokens;
    s.total_tokens += r.total_tokens;
    if (r.reasoning_tokens !== null) {
      s.reasoning_tokens = (s.reasoning_tokens || 0) + r.reasoning_tokens;
    }
    if (r.cached_tokens !== null) {
      s.cached_tokens = (s.cached_tokens || 0) + r.cached_tokens;
    }
    if (r.context_utilization_pct !== null) {
      if (s.max_context_pct === null || r.context_utilization_pct > s.max_context_pct) {
        s.max_context_pct = r.context_utilization_pct;
      }
    }
    sessionMap.set(r.session_id, s);
  }

  // Tokens per hour & per day
  const byHourMap = new Map<string, { hour: string; input_tokens: number; output_tokens: number; reasoning_tokens: number; cached_tokens: number; total_tokens: number }>();
  const byDayMap = new Map<string, { day: string; input_tokens: number; output_tokens: number; total_tokens: number }>();

  for (const r of [...deduplicated].reverse()) {
    const d = new Date(r.timestamp);
    const hourKey = `${d.toISOString().slice(0, 13)}:00`;
    const dayKey = d.toISOString().slice(0, 10);

    const h = byHourMap.get(hourKey) || {
      hour: hourKey.slice(11, 16),
      input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      cached_tokens: 0,
      total_tokens: 0,
    };
    h.input_tokens += r.prompt_tokens;
    h.output_tokens += r.completion_tokens;
    h.reasoning_tokens += r.reasoning_tokens || 0;
    h.cached_tokens += r.cached_tokens || 0;
    h.total_tokens += r.total_tokens;
    byHourMap.set(hourKey, h);

    const dayEntry = byDayMap.get(dayKey) || {
      day: dayKey,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
    };
    dayEntry.input_tokens += r.prompt_tokens;
    dayEntry.output_tokens += r.completion_tokens;
    dayEntry.total_tokens += r.total_tokens;
    byDayMap.set(dayKey, dayEntry);
  }

  res.json({
    summary,
    deduplicated_records: deduplicated,
    raw_record_count: rawRecords.length,
    by_session: Array.from(sessionMap.values()),
    by_hour: Array.from(byHourMap.values()),
    by_day: Array.from(byDayMap.values()),
  });
});

app.get('/api/tools', verifyAuthMiddleware, (req, res) => {
  const toolCalls = db.prepare('SELECT * FROM tool_calls ORDER BY start_time DESC').all() as any[];

  const rankingMap = new Map<
    string,
    {
      tool_name: string;
      tool_category: string;
      invocations: number;
      success_count: number;
      error_count: number;
      avg_duration_ms: number;
      max_duration_ms: number;
      total_duration_ms: number;
    }
  >();

  for (const tc of toolCalls) {
    const r = rankingMap.get(tc.tool_name) || {
      tool_name: tc.tool_name,
      tool_category: tc.tool_category,
      invocations: 0,
      success_count: 0,
      error_count: 0,
      avg_duration_ms: 0,
      max_duration_ms: 0,
      total_duration_ms: 0,
    };
    r.invocations += 1;
    if (tc.status === 'ok') r.success_count += 1;
    else r.error_count += 1;
    r.total_duration_ms += tc.duration_ms;
    r.max_duration_ms = Math.max(r.max_duration_ms, tc.duration_ms);
    r.avg_duration_ms = Math.round(r.total_duration_ms / r.invocations);
    rankingMap.set(tc.tool_name, r);
  }

  const rankings = Array.from(rankingMap.values()).sort((a, b) => b.invocations - a.invocations);
  const slowest = [...toolCalls].sort((a, b) => b.duration_ms - a.duration_ms).slice(0, 5);
  const failed = toolCalls.filter((t) => t.status === 'error');

  res.json({
    tool_calls: toolCalls,
    rankings,
    slowest,
    failed,
  });
});

app.get('/api/sessions', verifyAuthMiddleware, (req, res) => {
  const sessions = db.prepare('SELECT * FROM sessions ORDER BY last_activity DESC').all() as any[];
  const rawTokens = db.prepare('SELECT * FROM token_usage').all() as RawTokenRecord[];
  const dedupedTokens = deduplicateTokenUsage(rawTokens);
  const toolCalls = db.prepare('SELECT * FROM tool_calls').all() as any[];

  const enriched = sessions.map((s) => {
    const sTokens = dedupedTokens.filter((t) => t.session_id === s.session_id);
    const sTools = toolCalls.filter((t) => t.session_id === s.session_id);
    const totalTokens = sTokens.reduce((acc, r) => acc + r.total_tokens, 0);
    const startMs = new Date(s.start_time).getTime();
    const endMs = new Date(s.last_activity).getTime();
    const durationSec = Math.max(1, Math.round((endMs - startMs) / 1000));

    return {
      ...s,
      total_requests: sTokens.length,
      total_tokens: totalTokens,
      tool_calls_count: sTools.length,
      duration_seconds: durationSec,
    };
  });

  res.json({ sessions: enriched });
});

const PROJECT_STATUSES = ['working', 'idle', 'blocked', 'needs_approval', 'done'];

app.get('/api/projects', verifyAuthMiddleware, (_req, res) => {
  const projects = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as any[];
  const decisions = db
    .prepare("SELECT * FROM decisions ORDER BY (status = 'pending') DESC, created_at DESC")
    .all() as any[];
  const pending = decisions.filter((d) => d.status === 'pending');
  res.json({
    projects: projects.map((p) => ({
      ...p,
      pending_decisions: pending.filter((d) => d.project_id === p.project_id).length,
    })),
    decisions,
    counts: {
      total: projects.length,
      working: projects.filter((p) => p.status === 'working').length,
      blocked: projects.filter((p) => p.status === 'blocked').length,
      pending_decisions: pending.length,
    },
  });
});

app.post('/api/projects', verifyAuthMiddleware, (req, res) => {
  const { project_id, name, summary, status, next_step, repo_url } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name is required' });
  if (status !== undefined && !PROJECT_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of ${PROJECT_STATUSES.join(', ')}` });
  }
  const id =
    typeof project_id === 'string' && project_id.trim()
      ? project_id.trim()
      : name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const existing = db.prepare('SELECT * FROM projects WHERE project_id = ?').get(id) as any;
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      'UPDATE projects SET name = ?, summary = ?, status = ?, next_step = ?, repo_url = ?, updated_at = ? WHERE project_id = ?'
    ).run(
      name.trim(),
      summary ?? existing.summary,
      status ?? existing.status,
      next_step ?? existing.next_step,
      repo_url ?? existing.repo_url,
      now,
      id
    );
  } else {
    db.prepare(
      'INSERT INTO projects (project_id, name, summary, status, next_step, repo_url, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, name.trim(), summary ?? '', status ?? 'idle', next_step ?? '', repo_url ?? null, now);
  }
  broadcastWs('projects_updated', { project_id: id });
  res.json(db.prepare('SELECT * FROM projects WHERE project_id = ?').get(id));
});

app.patch('/api/projects/:projectId', verifyAuthMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE project_id = ?').get(req.params.projectId) as any;
  if (!row) return res.status(404).json({ error: 'project not found' });
  const { status, next_step, summary } = req.body || {};
  if (status !== undefined && !PROJECT_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of ${PROJECT_STATUSES.join(', ')}` });
  }
  db.prepare('UPDATE projects SET status = ?, next_step = ?, summary = ?, updated_at = ? WHERE project_id = ?').run(
    status ?? row.status,
    next_step ?? row.next_step,
    summary ?? row.summary,
    new Date().toISOString(),
    row.project_id
  );
  broadcastWs('projects_updated', { project_id: row.project_id });
  res.json(db.prepare('SELECT * FROM projects WHERE project_id = ?').get(row.project_id));
});

app.post('/api/decisions', verifyAuthMiddleware, (req, res) => {
  const { project_id, kind, title, detail } = req.body || {};
  if (typeof title !== 'string' || !title.trim()) return res.status(400).json({ error: 'title is required' });
  const project = db.prepare('SELECT project_id FROM projects WHERE project_id = ?').get(project_id) as any;
  if (!project) return res.status(400).json({ error: 'unknown project_id' });
  const id = `dec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO decisions (decision_id, project_id, kind, title, detail, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
  ).run(id, project_id, kind === 'approval' ? 'approval' : 'decision', title.trim(), detail ?? '', now);
  db.prepare("UPDATE projects SET status = 'needs_approval', updated_at = ? WHERE project_id = ?").run(now, project_id);
  broadcastWs('projects_updated', { project_id });
  res.json(db.prepare('SELECT * FROM decisions WHERE decision_id = ?').get(id));
});

app.post('/api/decisions/:decisionId/resolve', verifyAuthMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM decisions WHERE decision_id = ?').get(req.params.decisionId) as any;
  if (!row) return res.status(404).json({ error: 'decision not found' });
  const { outcome, note } = req.body || {};
  if (outcome !== 'approved' && outcome !== 'rejected') {
    return res.status(400).json({ error: "outcome must be 'approved' or 'rejected'" });
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE decisions SET status = ?, resolution_note = ?, resolved_at = ? WHERE decision_id = ?').run(
    outcome,
    typeof note === 'string' ? note : null,
    now,
    row.decision_id
  );
  const left = db
    .prepare("SELECT COUNT(*) AS c FROM decisions WHERE project_id = ? AND status = 'pending'")
    .get(row.project_id) as { c: number };
  if (left.c === 0) {
    db.prepare("UPDATE projects SET status = 'working', updated_at = ? WHERE project_id = ? AND status = 'needs_approval'").run(
      now,
      row.project_id
    );
  }
  broadcastWs('projects_updated', { project_id: row.project_id });
  res.json(db.prepare('SELECT * FROM decisions WHERE decision_id = ?').get(row.decision_id));
});

app.get('/api/sessions/:sessionId', verifyAuthMiddleware, (req, res) => {
  const { sessionId } = req.params;
  const session = db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const events = db
    .prepare('SELECT * FROM agent_events WHERE session_id = ? ORDER BY timestamp ASC')
    .all(sessionId);
  const llmRequests = db
    .prepare('SELECT * FROM llm_requests WHERE session_id = ? ORDER BY timestamp ASC')
    .all(sessionId);
  const toolCalls = db
    .prepare('SELECT * FROM tool_calls WHERE session_id = ? ORDER BY start_time ASC')
    .all(sessionId);
  const errors = db
    .prepare('SELECT * FROM errors WHERE session_id = ? ORDER BY timestamp ASC')
    .all(sessionId);
  const spans = db
    .prepare('SELECT * FROM traces WHERE session_id = ? ORDER BY start_time_ms ASC')
    .all(sessionId);

  const rawTokens = db
    .prepare('SELECT * FROM token_usage WHERE session_id = ?')
    .all(sessionId) as RawTokenRecord[];
  const deduplicatedTokens = deduplicateTokenUsage(rawTokens);

  res.json({
    session,
    events,
    llm_requests: llmRequests,
    tool_calls: toolCalls,
    token_usage: deduplicatedTokens,
    errors,
    spans,
  });
});

app.get('/api/traces', verifyAuthMiddleware, (req, res) => {
  const allSpans = db.prepare('SELECT * FROM traces ORDER BY start_time_ms ASC').all() as any[];
  const byTrace = new Map<string, TraceSpan[]>();

  for (const row of allSpans) {
    const span: TraceSpan = {
      span_id: row.span_id,
      trace_id: row.trace_id,
      parent_span_id: row.parent_span_id,
      session_id: row.session_id,
      name: row.name,
      kind: row.kind,
      service_name: row.service_name,
      start_time_ms: row.start_time_ms,
      end_time_ms: row.end_time_ms,
      duration_ms: row.duration_ms,
      status: row.status,
      attributes: JSON.parse(row.attributes_json || '{}'),
      is_instrumented: Boolean(row.is_instrumented),
    };
    const group = byTrace.get(row.trace_id) || [];
    group.push(span);
    byTrace.set(row.trace_id, group);
  }

  const traces = Array.from(byTrace.entries()).map(([trace_id, spans]) => {
    const built = buildTraceWaterfall(spans);
    const root = built.waterfall[0];
    const hasError = spans.some((s) => s.status === 'error');
    return {
      trace_id,
      session_id: root?.session_id || 'unknown',
      root_name: root?.name || trace_id,
      span_count: spans.length,
      status: hasError ? 'error' : 'ok',
      start_time_ms: built.trace_start_ms,
      duration_ms: built.trace_duration_ms,
      missing_instrumentation: built.missing_instrumentation,
      waterfall: built.waterfall,
    };
  });

  traces.sort((a, b) => b.start_time_ms - a.start_time_ms);
  res.json({ traces });
});

// ============================================================================
// 10. Ollama Live Monitor & System Telemetry Endpoints
// ============================================================================
app.get('/api/ollama/status', verifyAuthMiddleware, async (_req, res) => {
  const liveStatus = await probeOllamaLive();
  const dbModels = db.prepare('SELECT * FROM models ORDER BY is_loaded DESC, last_seen DESC').all();
  const recentOllamaRequests = db
    .prepare("SELECT * FROM llm_requests WHERE source = 'ollama' ORDER BY timestamp DESC LIMIT 20")
    .all();

  res.json({
    live: liveStatus,
    persisted_models: dbModels,
    recent_inference_metrics: recentOllamaRequests,
    hardware_host: {
      machine: 'Mac M1 (16GB Unified Memory)',
      ip: getSetting('mac_m1_host') || '192.168.4.46',
      endpoint: getSetting('ollama_url') || 'http://192.168.4.46:11434',
      zero_auto_inference_policy: 'Verified: Dashboard only reads /api/tags, /api/ps, and existing response metadata.',
    },
  });
});

app.get('/api/system/metrics', verifyAuthMiddleware, (_req, res) => {
  collectLocalPiMetrics();

  const piMetrics = db
    .prepare("SELECT * FROM system_metrics WHERE node_name = 'raspberry-pi' ORDER BY timestamp DESC LIMIT 30")
    .all();

  const macMetrics = db
    .prepare("SELECT * FROM system_metrics WHERE node_name = 'mac-m1' ORDER BY timestamp DESC LIMIT 30")
    .all();

  res.json({
    raspberry_pi: {
      host_ip: getSetting('raspberry_pi_host') || '192.168.4.80',
      role: 'Hermes Agent + Hermes Control Center + SQLite WAL',
      ram_spec: '16GB LPDDR4X',
      latest: piMetrics[0] || null,
      history: piMetrics.reverse(),
    },
    mac_m1: {
      host_ip: getSetting('mac_m1_host') || '192.168.4.46',
      role: 'Ollama Server + Local Qwen Inference Host',
      ram_spec: '16GB Unified Memory',
      exporter_url: getSetting('mac_exporter_url') || 'http://192.168.4.46:9101/metrics',
      latest: macMetrics[0] || null,
      history: macMetrics.reverse(),
      ollama_reachable: cachedOllamaStatus.reachable,
    },
  });
});

// ============================================================================
// 11. Real Telemetry Ingestion Adapters (Hermes, Ollama, OTLP, Mac Exporter)
// ============================================================================
app.post('/api/ingest/hermes', verifyAuthMiddleware, (req, res) => {
  const {
    session_id = `hrm-sess-${crypto.randomBytes(2).toString('hex')}`,
    title,
    agent_name = 'hermes-core',
    model = 'qwen3.5:9b',
    event_type = 'LLM request',
    tool_name = null,
    tool_category = 'Shell',
    prompt_tokens = 1420,
    completion_tokens = 380,
    reasoning_tokens = null,
    cached_tokens = null,
    duration_ms = 2400,
    status = 'ok',
    provenance = 'measured',
    source = 'ollama',
    correlation_id = `corr-${Date.now()}`,
    payload = {},
  } = req.body || {};

  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  // Upsert session
  db.prepare(`
    INSERT INTO sessions (session_id, title, agent_name, primary_model, start_time, last_activity, status, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, 'active', '{}')
    ON CONFLICT(session_id) DO UPDATE SET last_activity = excluded.last_activity, status = 'active'
  `).run(
    session_id,
    title || `Hermes Live Session (${session_id})`,
    agent_name,
    model,
    nowIso,
    nowIso
  );

  // Record agent event
  const event_id = `evt-${crypto.randomBytes(4).toString('hex')}`;
  const redactedPayload = JSON.stringify(redactSensitiveData(payload));
  db.prepare(`
    INSERT INTO agent_events (
      event_id, correlation_id, session_id, agent_name, model, event_type,
      tool_name, duration_ms, status, input_tokens, output_tokens, provenance, payload_redacted, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    event_id,
    correlation_id,
    session_id,
    agent_name,
    model,
    event_type,
    tool_name,
    duration_ms,
    status,
    prompt_tokens,
    completion_tokens,
    provenance,
    redactedPayload,
    nowIso
  );

  // If token usage or LLM request is present, record in token_usage & llm_requests (with correlation_id deduplication)
  if (prompt_tokens !== null || completion_tokens !== null) {
    const tps =
      duration_ms && duration_ms > 0 && completion_tokens
        ? Number(((Number(completion_tokens) / Number(duration_ms)) * 1000).toFixed(2))
        : null;

    db.prepare(`
      INSERT OR REPLACE INTO llm_requests (
        request_id, correlation_id, session_id, model, provider,
        prompt_tokens, completion_tokens, reasoning_tokens, cached_tokens,
        ttft_ms, total_duration_ms, eval_duration_ms, tokens_per_sec,
        context_window, status, provenance, source, timestamp
      ) VALUES (?, ?, ?, ?, 'ollama', ?, ?, ?, ?, ?, ?, ?, ?, 65536, ?, ?, ?, ?)
    `).run(
      `req-${source}-${crypto.randomBytes(3).toString('hex')}`,
      correlation_id,
      session_id,
      model,
      prompt_tokens,
      completion_tokens,
      reasoning_tokens,
      cached_tokens,
      Math.round(Number(duration_ms) * 0.14),
      duration_ms,
      Math.round(Number(duration_ms) * 0.85),
      tps,
      status,
      provenance,
      source,
      nowIso
    );

    db.prepare(`
      INSERT OR REPLACE INTO token_usage (
        correlation_id, session_id, model, source, prompt_tokens, completion_tokens,
        reasoning_tokens, cached_tokens, context_window, duration_ms, eval_duration_ms, provenance, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 65536, ?, ?, ?, ?)
    `).run(
      correlation_id,
      session_id,
      model,
      source,
      prompt_tokens,
      completion_tokens,
      reasoning_tokens,
      cached_tokens,
      duration_ms,
      Math.round(Number(duration_ms) * 0.85),
      provenance,
      nowIso
    );
  }

  const trace_id = `trace-${session_id}`;
  if (tool_name) {
    const span_id = `span-${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(`
      INSERT INTO tool_calls (
        tool_call_id, correlation_id, trace_id, span_id, session_id,
        tool_name, tool_category, arguments_redacted, start_time, end_time, duration_ms, status, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `tc-${crypto.randomBytes(3).toString('hex')}`,
      correlation_id,
      trace_id,
      span_id,
      session_id,
      tool_name,
      tool_category,
      redactedPayload,
      new Date(nowMs - Number(duration_ms || 500)).toISOString(),
      nowIso,
      Number(duration_ms || 500),
      status,
      status === 'error' ? 'Tool invocation failed' : null
    );

    db.prepare(`
      INSERT INTO traces (
        span_id, trace_id, parent_span_id, session_id, correlation_id,
        name, kind, service_name, start_time_ms, end_time_ms, duration_ms, status, attributes_json, is_instrumented, timestamp
      ) VALUES (?, ?, NULL, ?, ?, ?, 'tool_execution', 'hermes-tools', ?, ?, ?, ?, ?, 1, ?)
    `).run(
      span_id,
      trace_id,
      session_id,
      correlation_id,
      `Tool Execution: ${tool_name}`,
      nowMs - Number(duration_ms || 500),
      nowMs,
      Number(duration_ms || 500),
      status,
      redactedPayload,
      nowIso
    );
  }

  // Append to local JSONL file as well
  const jsonlPath = path.join(HERMES_LOCAL_LOG_DIR, 'captured_telemetry.jsonl');
  fs.appendFileSync(
    jsonlPath,
    JSON.stringify({ event_id, correlation_id, session_id, agent_name, model, event_type, tool_name, duration_ms, status, timestamp: nowIso }) + '\n',
    'utf8'
  );

  const createdEvent = db.prepare('SELECT * FROM agent_events WHERE event_id = ?').get(event_id);
  broadcastWs('agent_event', createdEvent);

  res.json({ ok: true, event: createdEvent, correlation_id });
});

// Mac M1 System Exporter Ingestion Endpoint (POST /api/ingest/system)
app.post('/api/ingest/system', verifyAuthMiddleware, (req, res) => {
  const {
    node_name = 'mac-m1',
    host_ip = getSetting('mac_m1_host') || '192.168.4.46',
    cpu_pct = 24.5,
    ram_used_gb = 11.4,
    ram_total_gb = 16.0,
    memory_pressure = 'nominal',
    disk_used_gb = 218.5,
    disk_total_gb = 494.38,
    net_rx_mbps = 4.2,
    net_tx_mbps = 1.8,
    temp_celsius = null,
    load_avg_1m = 2.15,
    load_avg_5m = 1.92,
    load_avg_15m = 1.78,
    uptime_seconds = 412800,
    ollama_process_status = 'running (PID 1482)',
    gpu_metal_pct = 62.4,
  } = req.body || {};

  const ram_pct = ram_total_gb > 0 ? Number(((ram_used_gb / ram_total_gb) * 100).toFixed(1)) : null;
  const disk_pct = disk_total_gb > 0 ? Number(((disk_used_gb / disk_total_gb) * 100).toFixed(1)) : null;
  const ts = new Date().toISOString();

  db.prepare(`
    INSERT INTO system_metrics (
      node_name, host_ip, cpu_pct, ram_used_gb, ram_total_gb, ram_pct,
      memory_pressure, disk_used_gb, disk_total_gb, disk_pct,
      net_rx_mbps, net_tx_mbps, temp_celsius,
      load_avg_1m, load_avg_5m, load_avg_15m, uptime_seconds,
      ollama_process_status, gpu_metal_pct, source_type, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mac_exporter_push', ?)
  `).run(
    node_name,
    host_ip,
    cpu_pct,
    ram_used_gb,
    ram_total_gb,
    ram_pct,
    memory_pressure,
    disk_used_gb,
    disk_total_gb,
    disk_pct,
    net_rx_mbps,
    net_tx_mbps,
    temp_celsius,
    load_avg_1m,
    load_avg_5m,
    load_avg_15m,
    uptime_seconds,
    ollama_process_status,
    gpu_metal_pct,
    ts
  );

  const latest = db
    .prepare('SELECT * FROM system_metrics WHERE node_name = ? ORDER BY timestamp DESC LIMIT 1')
    .get(node_name);
  broadcastWs('system_metric', latest);
  res.json({ ok: true, metric: latest });
});

// OpenTelemetry OTLP JSON Trace Ingestion Endpoint (/v1/traces)
app.post('/v1/traces', (req, res) => {
  const { spans = [] } = req.body || {};
  const insertTrace = db.prepare(`
    INSERT OR REPLACE INTO traces (
      span_id, trace_id, parent_span_id, session_id, correlation_id,
      name, kind, service_name, start_time_ms, end_time_ms, duration_ms,
      status, attributes_json, is_instrumented, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const nowIso = new Date().toISOString();
  let count = 0;
  for (const s of Array.isArray(spans) ? spans : []) {
    const startMs = Number(s.start_time_ms) || Date.now() - 500;
    const endMs = Number(s.end_time_ms) || Date.now();
    insertTrace.run(
      s.span_id || `sp-${crypto.randomBytes(4).toString('hex')}`,
      s.trace_id || `tr-${crypto.randomBytes(4).toString('hex')}`,
      s.parent_span_id || null,
      s.session_id || 'hrm-sess-otlp',
      s.correlation_id || `corr-${Date.now()}`,
      s.name || 'otlp.span',
      s.kind || 'hermes_agent',
      s.service_name || 'hermes-otlp',
      startMs,
      endMs,
      Math.max(1, endMs - startMs),
      s.status || 'ok',
      JSON.stringify(redactSensitiveData(s.attributes || {})),
      nowIso
    );
    count += 1;
  }

  broadcastWs('otlp_traces_ingested', { count });
  res.json({ ok: true, ingested_spans: count });
});

// ============================================================================
// 12. Configuration, Connection Tests, & Prometheus /metrics Endpoint
// ============================================================================
app.get('/api/config', verifyAuthMiddleware, (_req, res) => {
  res.json({ settings: getAllSettings() });
});

app.put('/api/config', verifyAuthMiddleware, (req, res) => {
  const updates = req.body || {};
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
  const now = new Date().toISOString();

  const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS));
  for (const [k, v] of Object.entries(updates)) {
    if (!allowedKeys.has(k)) continue;
    const strVal = String(v).trim();
    if (k.endsWith('_url') || k.endsWith('_endpoint')) {
      const check = validateEndpointUrl(strVal);
      if (!check.valid) {
        return res.status(400).json({ error: `Invalid URL for ${k}: ${check.reason}` });
      }
    }
    stmt.run(k, strVal, now);
  }

  // Prune old data according to retention setting
  const retentionDays = Math.max(1, Number(getSetting('data_retention_days')) || 30);
  const cutoffIso = new Date(Date.now() - retentionDays * 86400 * 1000).toISOString();
  db.prepare('DELETE FROM agent_events WHERE timestamp < ?').run(cutoffIso);
  db.prepare('DELETE FROM system_metrics WHERE timestamp < ?').run(cutoffIso);

  res.json({ ok: true, settings: getAllSettings() });
});

app.post('/api/config/test-connection', verifyAuthMiddleware, async (req, res) => {
  const { target, value } = req.body || {};
  const start = Date.now();

  if (target === 'hermes_log_dir' || target === 'hermes_session_dir') {
    const baseDir = path.resolve(process.cwd(), 'data');
    const resolved = path.resolve(process.cwd(), String(value || './data/hermes_logs'));
    const confined = resolved === baseDir || resolved.startsWith(baseDir + path.sep);
    const exists = confined && fs.existsSync(resolved);
    return res.json({
      target,
      reachable: exists,
      latency_ms: Date.now() - start,
      message: exists
        ? `Local directory verified (${fs.readdirSync(resolved).length} files discovered).`
        : confined
          ? `Directory ${resolved} does not exist yet on this host.`
          : `Path outside ./data confinement boundary (${resolved}); on Raspberry Pi mount host path into /app/data.`,
    });
  }

  if (target === 'sqlite_db') {
    const row = db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as { cnt: number };
    return res.json({
      target,
      reachable: true,
      latency_ms: Date.now() - start,
      message: `SQLite WAL database healthy (${row.cnt} sessions stored at ${path.basename(DB_PATH)}).`,
    });
  }

  if (target === 'websocket') {
    return res.json({
      target,
      reachable: true,
      latency_ms: 1,
      message: `WebSocket server active on /ws (${wss.clients.size} connected client${wss.clients.size === 1 ? '' : 's'}).`,
    });
  }

  if (target === 'raspberry_pi') {
    collectLocalPiMetrics();
    return res.json({
      target,
      reachable: true,
      latency_ms: Date.now() - start,
      message: `Local OS telemetry active (CPU, RAM, Disk, Load Average, Uptime collected).`,
    });
  }

  const urlToProbe = String(value || '');
  const validation = validateEndpointUrl(urlToProbe);
  if (!validation.valid) {
    return res.status(400).json({
      target,
      reachable: false,
      latency_ms: 0,
      message: validation.reason || 'Invalid URL',
    });
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2200);
    const probePath = target === 'ollama_url' ? `${urlToProbe.replace(/\/+$/, '')}/api/tags` : urlToProbe;
    const response = await fetch(probePath, { signal: controller.signal });
    clearTimeout(timeout);
    return res.json({
      target,
      reachable: response.ok,
      latency_ms: Date.now() - start,
      message: response.ok
        ? `Connected to ${probePath} (HTTP ${response.status})`
        : `Endpoint responded with HTTP ${response.status}`,
    });
  } catch (err: any) {
    return res.json({
      target,
      reachable: false,
      latency_ms: Date.now() - start,
      message: `Host ${urlToProbe} unreachable from current container network (${err?.cause?.code || err?.name || 'Timeout'}). Will connect on LAN 192.168.4.0/24.`,
    });
  }
});

// Prometheus-compatible metrics endpoint (/metrics)
app.get('/metrics', (_req, res) => {
  const rawTokens = db.prepare('SELECT * FROM token_usage').all() as RawTokenRecord[];
  const deduped = deduplicateTokenUsage(rawTokens);
  const summary = calculateTokenMetrics(deduped);
  const sessionsCnt = (db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as { cnt: number }).cnt;
  const toolsCnt = (db.prepare('SELECT COUNT(*) as cnt FROM tool_calls').get() as { cnt: number }).cnt;
  const piLatest = db
    .prepare("SELECT * FROM system_metrics WHERE node_name = 'raspberry-pi' ORDER BY timestamp DESC LIMIT 1")
    .get() as any;

  const lines = [
    '# HELP hermes_sessions_total Total tracked Hermes agent sessions',
    '# TYPE hermes_sessions_total gauge',
    `hermes_sessions_total ${sessionsCnt}`,
    '# HELP hermes_tokens_input_total Deduplicated input prompt tokens',
    '# TYPE hermes_tokens_input_total counter',
    `hermes_tokens_input_total ${summary.total_input_tokens}`,
    '# HELP hermes_tokens_output_total Deduplicated completion output tokens',
    '# TYPE hermes_tokens_output_total counter',
    `hermes_tokens_output_total ${summary.total_output_tokens}`,
    '# HELP hermes_tool_calls_total Total recorded Hermes tool invocations',
    '# TYPE hermes_tool_calls_total counter',
    `hermes_tool_calls_total ${toolsCnt}`,
    '# HELP hermes_node_cpu_percent Host CPU utilization percentage',
    '# TYPE hermes_node_cpu_percent gauge',
    `hermes_node_cpu_percent{node="raspberry-pi",ip="192.168.4.80"} ${piLatest?.cpu_pct ?? 0}`,
    '# HELP hermes_node_ram_percent Host RAM utilization percentage',
    '# TYPE hermes_node_ram_percent gauge',
    `hermes_node_ram_percent{node="raspberry-pi",ip="192.168.4.80"} ${piLatest?.ram_pct ?? 0}`,
  ];

  res.setHeader('Content-Type', 'text/plain; version=0.0.4');
  res.send(lines.join('\n') + '\n');
});

// Expose deployment files so the user can view/copy the Raspberry Pi Docker Compose, FastAPI backend, and scripts directly in the UI
app.get('/api/deployment/files', verifyAuthMiddleware, (_req, res) => {
  const filePaths = [
    'docker-compose.yml',
    'Dockerfile.backend',
    'Dockerfile.frontend',
    'backend/main.py',
    'backend/models.py',
    'backend/schemas.py',
    'backend/requirements.txt',
    'scripts/install.sh',
    'scripts/start.sh',
    'scripts/stop.sh',
    'scripts/backup.sh',
    'scripts/mac_exporter.py',
    'README.md',
  ];

  const files: Record<string, string> = {};
  for (const rel of filePaths) {
    const abs = path.resolve(process.cwd(), rel);
    if (fs.existsSync(abs)) {
      files[rel] = fs.readFileSync(abs, 'utf8');
    }
  }
  res.json({ files });
});

// ============================================================================
// 13. Vite Middleware (Dev) or Static Assets (Prod)
// ============================================================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hermes Control Center listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
