from pydantic import BaseModel, Field
from typing import Optional, Dict, Any, List, Literal


class HermesIngestPayload(BaseModel):
    session_id: str = Field(..., min_length=3, max_length=128)
    title: Optional[str] = None
    agent_name: str = "hermes-core"
    model: str = "qwen3.5:9b"
    event_type: Literal[
        "User message",
        "Assistant response",
        "LLM request",
        "Tool started",
        "Tool completed",
        "Sub-agent started",
        "Sub-agent completed",
        "Error",
        "Retry",
    ] = "LLM request"
    tool_name: Optional[str] = None
    tool_category: str = "Shell"
    prompt_tokens: Optional[int] = None
    completion_tokens: Optional[int] = None
    reasoning_tokens: Optional[int] = None
    cached_tokens: Optional[int] = None
    duration_ms: Optional[int] = None
    status: Literal["ok", "error", "running", "warning"] = "ok"
    provenance: Literal["measured", "calculated", "estimated", "unavailable"] = "measured"
    source: Literal["hermes", "ollama", "otlp"] = "ollama"
    correlation_id: str
    payload: Dict[str, Any] = Field(default_factory=dict)


class SystemMetricIngestPayload(BaseModel):
    node_name: Literal["raspberry-pi", "mac-m1"]
    host_ip: str
    cpu_pct: Optional[float] = None
    ram_used_gb: Optional[float] = None
    ram_total_gb: Optional[float] = None
    memory_pressure: Optional[str] = None
    disk_used_gb: Optional[float] = None
    disk_total_gb: Optional[float] = None
    net_rx_mbps: Optional[float] = None
    net_tx_mbps: Optional[float] = None
    temp_celsius: Optional[float] = None
    load_avg_1m: Optional[float] = None
    load_avg_5m: Optional[float] = None
    load_avg_15m: Optional[float] = None
    uptime_seconds: Optional[int] = None
    ollama_process_status: Optional[str] = None
    gpu_metal_pct: Optional[float] = None


class OTLPSpanPayload(BaseModel):
    span_id: str
    trace_id: str
    parent_span_id: Optional[str] = None
    session_id: str
    correlation_id: str
    name: str
    kind: str
    service_name: str
    start_time_ms: int
    end_time_ms: int
    status: str = "ok"
    attributes: Dict[str, Any] = Field(default_factory=dict)


class OTLPTraceBatch(BaseModel):
    spans: List[OTLPSpanPayload]
