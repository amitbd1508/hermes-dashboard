"""
Hermes Control Center — Self-Hosted FastAPI Backend
Designed for Raspberry Pi 16GB (ARM64) monitoring Hermes Agent & Mac M1 Ollama (192.168.4.46:11434).
"""
import os
import re
import json
import time
import secrets
import hashlib
import psutil
import httpx
from datetime import datetime, timezone
from typing import List, Dict, Any
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from .models import (
    Base,
    engine,
    SessionLocal,
    SessionModel,
    AgentEventModel,
    LLMRequestModel,
    TokenUsageModel,
    ToolCallModel,
    DiscoveredModel,
    SystemMetricModel,
    TraceSpanModel,
)
from .schemas import HermesIngestPayload, SystemMetricIngestPayload, OTLPTraceBatch

Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Hermes Control Center API",
    description="Self-hosted AI Agent Observability Platform for Hermes Agent & Ollama",
    version="1.0.0",
)

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://192.168.4.46:11434")
RASPBERRY_PI_HOST = os.getenv("RASPBERRY_PI_HOST", "192.168.4.80")

SENSITIVE_KEY_RE = re.compile(r"(api[-_]?key|secret|password|passwd|token|authorization|cookie|private[-_]?key)", re.I)
SENSITIVE_VAL_RE = re.compile(r"(sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z-_]{25,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*)", re.I)


def redact_payload(obj: Any) -> Any:
    if isinstance(obj, str):
        return SENSITIVE_VAL_RE.sub("[REDACTED_SECRET]", obj)
    if isinstance(obj, list):
        return [redact_payload(x) for x in obj]
    if isinstance(obj, dict):
        return {
            k: ("[REDACTED]" if SENSITIVE_KEY_RE.search(k) else redact_payload(v))
            for k, v in obj.items()
        }
    return obj


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, event_type: str, data: Any):
        msg = json.dumps({
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": data,
        })
        for connection in list(self.active_connections):
            try:
                await connection.send_text(msg)
            except Exception:
                self.disconnect(connection)


manager = ConnectionManager()


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        await websocket.send_text(json.dumps({
            "type": "connected",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": {"host": RASPBERRY_PI_HOST, "ollama": OLLAMA_BASE_URL},
        }))
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)


@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "raspberry_pi_host": RASPBERRY_PI_HOST,
        "ollama_base_url": OLLAMA_BASE_URL,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/api/ollama/probe")
async def probe_ollama(db: Session = Depends(get_db)):
    """
    Polls real Ollama /api/tags and /api/ps endpoints on Mac M1 (192.168.4.46:11434).
    Never issues automatic /api/generate or /api/chat inference requests.
    """
    start = time.time()
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            tags_res = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            ps_res = await client.get(f"{OLLAMA_BASE_URL}/api/ps")
            tags_res.raise_for_status()
            tags_data = tags_res.json()
            ps_data = ps_res.json() if ps_res.status_code == 200 else {"models": []}

            running_names = {m.get("name") for m in ps_data.get("models", [])}
            now_iso = datetime.now(timezone.utc).isoformat()
            for m in tags_data.get("models", []):
                name = m.get("name")
                details = m.get("details", {})
                record = DiscoveredModel(
                    model_name=name,
                    provider="ollama",
                    family=details.get("family"),
                    parameter_size=details.get("parameter_size"),
                    quantization_level=details.get("quantization_level"),
                    context_window=65536 if "64k" in name else 32768,
                    vram_bytes=m.get("size"),
                    digest=m.get("digest"),
                    is_loaded=1 if name in running_names else 0,
                    discovered_from="ollama_api_live",
                    last_seen=now_iso,
                )
                db.merge(record)
            db.commit()

            return {
                "reachable": True,
                "latency_ms": round((time.time() - start) * 1000),
                "installed_models": tags_data.get("models", []),
                "running_models": ps_data.get("models", []),
            }
    except Exception as exc:
        return {
            "reachable": False,
            "error": str(exc),
            "installed_models": [],
            "running_models": [],
        }


@app.post("/api/ingest/hermes")
async def ingest_hermes_event(body: HermesIngestPayload, db: Session = Depends(get_db)):
    now_iso = datetime.now(timezone.utc).isoformat()
    redacted = json.dumps(redact_payload(body.payload))

    sess = db.query(SessionModel).filter_by(session_id=body.session_id).first()
    if not sess:
        sess = SessionModel(
            session_id=body.session_id,
            title=body.title or f"Session {body.session_id}",
            agent_name=body.agent_name,
            primary_model=body.model,
            start_time=now_iso,
            last_activity=now_iso,
            status="active",
        )
        db.add(sess)
    else:
        sess.last_activity = now_iso

    evt = AgentEventModel(
        event_id=f"evt-{secrets.token_hex(4)}",
        correlation_id=body.correlation_id,
        session_id=body.session_id,
        agent_name=body.agent_name,
        model=body.model,
        event_type=body.event_type,
        tool_name=body.tool_name,
        duration_ms=body.duration_ms,
        status=body.status,
        input_tokens=body.prompt_tokens,
        output_tokens=body.completion_tokens,
        provenance=body.provenance,
        payload_redacted=redacted,
        timestamp=now_iso,
    )
    db.add(evt)

    if body.prompt_tokens is not None or body.completion_tokens is not None:
        tok = TokenUsageModel(
            correlation_id=body.correlation_id,
            session_id=body.session_id,
            model=body.model,
            source=body.source,
            prompt_tokens=body.prompt_tokens,
            completion_tokens=body.completion_tokens,
            reasoning_tokens=body.reasoning_tokens,
            cached_tokens=body.cached_tokens,
            context_window=65536,
            duration_ms=body.duration_ms,
            eval_duration_ms=body.duration_ms,
            provenance=body.provenance,
            timestamp=now_iso,
        )
        db.merge(tok)

    db.commit()
    await manager.broadcast("agent_event", {"event_id": evt.event_id, "correlation_id": body.correlation_id})
    return {"ok": True, "event_id": evt.event_id}
