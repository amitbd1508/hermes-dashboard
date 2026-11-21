from sqlalchemy import Column, Integer, String, Float, Text, UniqueConstraint, create_engine
from sqlalchemy.orm import declarative_base, sessionmaker
import os

DB_PATH = os.getenv("SQLITE_DB_PATH", "./data/hermes_control_center.db")
os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)

SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class SessionModel(Base):
    __tablename__ = "sessions"
    session_id = Column(String, primary_key=True, index=True)
    title = Column(String, nullable=True)
    agent_name = Column(String, nullable=False)
    primary_model = Column(String, nullable=False)
    start_time = Column(String, nullable=False)
    last_activity = Column(String, nullable=False)
    status = Column(String, nullable=False, default="active")
    metadata_json = Column(Text, nullable=False, default="{}")


class AgentEventModel(Base):
    __tablename__ = "agent_events"
    event_id = Column(String, primary_key=True, index=True)
    correlation_id = Column(String, nullable=False, index=True)
    session_id = Column(String, nullable=False, index=True)
    agent_name = Column(String, nullable=False)
    model = Column(String, nullable=False)
    event_type = Column(String, nullable=False)
    tool_name = Column(String, nullable=True)
    duration_ms = Column(Integer, nullable=True)
    status = Column(String, nullable=False)
    input_tokens = Column(Integer, nullable=True)
    output_tokens = Column(Integer, nullable=True)
    provenance = Column(String, nullable=False, default="measured")
    payload_redacted = Column(Text, nullable=False, default="{}")
    timestamp = Column(String, nullable=False, index=True)


class LLMRequestModel(Base):
    __tablename__ = "llm_requests"
    __table_args__ = (UniqueConstraint("correlation_id", "source", name="uq_llm_corr_source"),)
    request_id = Column(String, primary_key=True)
    correlation_id = Column(String, nullable=False, index=True)
    session_id = Column(String, nullable=False, index=True)
    model = Column(String, nullable=False)
    provider = Column(String, nullable=False, default="ollama")
    prompt_tokens = Column(Integer, nullable=True)
    completion_tokens = Column(Integer, nullable=True)
    reasoning_tokens = Column(Integer, nullable=True)
    cached_tokens = Column(Integer, nullable=True)
    ttft_ms = Column(Integer, nullable=True)
    total_duration_ms = Column(Integer, nullable=False)
    load_duration_ms = Column(Integer, nullable=True)
    prompt_eval_duration_ms = Column(Integer, nullable=True)
    eval_duration_ms = Column(Integer, nullable=True)
    tokens_per_sec = Column(Float, nullable=True)
    context_window = Column(Integer, nullable=True)
    status = Column(String, nullable=False, default="ok")
    error_message = Column(Text, nullable=True)
    provenance = Column(String, nullable=False, default="measured")
    source = Column(String, nullable=False, default="ollama")
    timestamp = Column(String, nullable=False, index=True)


class TokenUsageModel(Base):
    __tablename__ = "token_usage"
    __table_args__ = (UniqueConstraint("correlation_id", "source", name="uq_token_corr_source"),)
    id = Column(Integer, primary_key=True, autoincrement=True)
    correlation_id = Column(String, nullable=False, index=True)
    session_id = Column(String, nullable=False, index=True)
    model = Column(String, nullable=False)
    source = Column(String, nullable=False)
    prompt_tokens = Column(Integer, nullable=True)
    completion_tokens = Column(Integer, nullable=True)
    reasoning_tokens = Column(Integer, nullable=True)
    cached_tokens = Column(Integer, nullable=True)
    context_window = Column(Integer, nullable=True)
    duration_ms = Column(Integer, nullable=True)
    eval_duration_ms = Column(Integer, nullable=True)
    provenance = Column(String, nullable=False, default="measured")
    timestamp = Column(String, nullable=False, index=True)


class ToolCallModel(Base):
    __tablename__ = "tool_calls"
    tool_call_id = Column(String, primary_key=True)
    correlation_id = Column(String, nullable=False, index=True)
    trace_id = Column(String, nullable=False, index=True)
    span_id = Column(String, nullable=False)
    session_id = Column(String, nullable=False, index=True)
    tool_name = Column(String, nullable=False)
    tool_category = Column(String, nullable=False)
    arguments_redacted = Column(Text, nullable=False)
    start_time = Column(String, nullable=False, index=True)
    end_time = Column(String, nullable=False)
    duration_ms = Column(Integer, nullable=False)
    status = Column(String, nullable=False)
    error_message = Column(Text, nullable=True)


class DiscoveredModel(Base):
    __tablename__ = "models"
    model_name = Column(String, primary_key=True)
    provider = Column(String, nullable=False, default="ollama")
    family = Column(String, nullable=True)
    parameter_size = Column(String, nullable=True)
    quantization_level = Column(String, nullable=True)
    context_window = Column(Integer, nullable=True)
    vram_bytes = Column(Integer, nullable=True)
    digest = Column(String, nullable=True)
    is_loaded = Column(Integer, nullable=False, default=0)
    discovered_from = Column(String, nullable=False, default="ollama_tags")
    last_seen = Column(String, nullable=False)


class SystemMetricModel(Base):
    __tablename__ = "system_metrics"
    id = Column(Integer, primary_key=True, autoincrement=True)
    node_name = Column(String, nullable=False, index=True)
    host_ip = Column(String, nullable=False)
    cpu_pct = Column(Float, nullable=True)
    ram_used_gb = Column(Float, nullable=True)
    ram_total_gb = Column(Float, nullable=True)
    ram_pct = Column(Float, nullable=True)
    memory_pressure = Column(String, nullable=True)
    disk_used_gb = Column(Float, nullable=True)
    disk_total_gb = Column(Float, nullable=True)
    disk_pct = Column(Float, nullable=True)
    net_rx_mbps = Column(Float, nullable=True)
    net_tx_mbps = Column(Float, nullable=True)
    temp_celsius = Column(Float, nullable=True)
    load_avg_1m = Column(Float, nullable=True)
    load_avg_5m = Column(Float, nullable=True)
    load_avg_15m = Column(Float, nullable=True)
    uptime_seconds = Column(Integer, nullable=True)
    ollama_process_status = Column(String, nullable=True)
    gpu_metal_pct = Column(Float, nullable=True)
    source_type = Column(String, nullable=False)
    timestamp = Column(String, nullable=False, index=True)


class TraceSpanModel(Base):
    __tablename__ = "traces"
    span_id = Column(String, primary_key=True)
    trace_id = Column(String, nullable=False, index=True)
    parent_span_id = Column(String, nullable=True)
    session_id = Column(String, nullable=False, index=True)
    correlation_id = Column(String, nullable=False)
    name = Column(String, nullable=False)
    kind = Column(String, nullable=False)
    service_name = Column(String, nullable=False)
    start_time_ms = Column(Integer, nullable=False)
    end_time_ms = Column(Integer, nullable=False)
    duration_ms = Column(Integer, nullable=False)
    status = Column(String, nullable=False)
    attributes_json = Column(Text, nullable=False, default="{}")
    is_instrumented = Column(Integer, nullable=False, default=1)
    timestamp = Column(String, nullable=False)
