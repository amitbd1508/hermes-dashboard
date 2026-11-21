# Hermes Control Center
### Open-Source, Self-Hosted AI Agent Observability Platform

Hermes Control Center is a lightweight, dark-mode-first observability platform designed for a split **Raspberry Pi 16GB (`192.168.4.80`)** + **Mac M1 16GB (`192.168.4.46`)** local AI infrastructure.

---

## 1. Infrastructure Topology

| Node | IP Address | Hardware | Role | Endpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Raspberry Pi** | `192.168.4.80` | 16GB RAM (ARM64) | Runs Hermes Agent, Hermes Control Center UI/API, SQLite WAL database | `http://192.168.4.80:3000` |
| **Mac M1** | `192.168.4.46` | 16GB Unified RAM | Runs Ollama Server (`qwen3.5:9b`, `qwen3-4b-64k`, `qwen2.5-3b-64k-agent`) & Mac Telemetry Exporter | `http://192.168.4.46:11434` |

---

## 2. Quick Start on Raspberry Pi (`192.168.4.80`)

```bash
# 1. Clone or copy project directory to Raspberry Pi
chmod +x scripts/*.sh
./scripts/install.sh

# 2. Launch with Docker Compose (ARM64 native)
docker compose up -d --build

# 3. Access dashboard from any device on your LAN
open http://192.168.4.80:3000
```

---

## 3. Ollama Integration (`192.168.4.46:11434`)

On the **Mac M1 (`192.168.4.46`)**, ensure Ollama is bound to the local LAN interface so the Raspberry Pi (`192.168.4.80`) can query `/api/tags` and `/api/ps`:

```bash
# On Mac M1 (192.168.4.46):
launchctl setenv OLLAMA_HOST "192.168.4.46:11434"
# Restart Ollama.app or run:
OLLAMA_HOST=192.168.4.46:11434 ollama serve
```

> **Zero Auto-Inference Guarantee:** Hermes Control Center never triggers `/api/generate` or `/api/chat` requests to probe models. It polls `/api/tags` and `/api/ps` and ingests response metadata from actual Hermes Agent requests.

---

## 4. Mac M1 System Telemetry Exporter

To stream real-time CPU usage, Unified Memory pressure, Disk I/O, Network throughput, and Ollama PID health from your Mac M1 to the Raspberry Pi:

```bash
# On Mac M1 (192.168.4.46):
pip3 install psutil
HERMES_DASHBOARD_URL="http://192.168.4.80:3000/api/ingest/system" python3 scripts/mac_exporter.py
```

---

## 5. Hermes Agent & OpenTelemetry Integration

Send correlated events from Hermes Agent hooks or log adapters to avoid double-counting tokens between Hermes logs and Ollama response metadata:

```bash
curl -X POST http://192.168.4.80:3000/api/ingest/hermes \
  -H "Content-Type: application/json" \
  -d '{
    "correlation_id": "corr-unique-req-id-001",
    "session_id": "hrm-sess-9001",
    "agent_name": "hermes-core",
    "model": "qwen3.5:9b",
    "event_type": "LLM request",
    "prompt_tokens": 2048,
    "completion_tokens": 512,
    "reasoning_tokens": 180,
    "cached_tokens": 1024,
    "duration_ms": 9400,
    "provenance": "measured",
    "source": "ollama"
  }'
```

### OpenTelemetry OTLP Trace Ingestion

Point your OTLP JSON exporter or Hermes trace hook to:
`POST http://192.168.4.80:3000/v1/traces`

### Prometheus Scrape Target

Add `192.168.4.80:3000/metrics` to your `prometheus.yml`:

```yaml
scrape_configs:
  - job_name: "hermes_control_center"
    static_configs:
      - targets: ["192.168.4.80:3000"]
```

---

## 6. Troubleshooting

1. **Ollama shows "Offline / Unreachable"**:
   - Verify `OLLAMA_HOST=192.168.4.46:11434` is set on the Mac M1 (by default Ollama binds only to `127.0.0.1:11434`).
   - Run `curl http://192.168.4.46:11434/api/tags` from the Raspberry Pi (`192.168.4.80`).
2. **Raspberry Pi CPU Temperature shows `Unavailable`**:
   - Ensure `/sys/class/thermal:/sys/class/thermal:ro` is volume-mounted in `docker-compose.yml`.
3. **SQLite Database Backup**:
   - Run `./scripts/backup.sh` to create an atomic hot backup in `./backups/`.
