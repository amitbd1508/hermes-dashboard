#!/usr/bin/env python3
"""
Hermes Control Center — Lightweight Mac M1 (192.168.4.46) Telemetry Exporter
Run on your Mac M1 (192.168.4.46) to push real macOS CPU, Unified Memory pressure,
disk usage, network I/O, and Ollama process status to the Raspberry Pi dashboard
at http://192.168.4.80:3000/api/ingest/system every 10 seconds.
"""
import os
import time
import json
import subprocess
import urllib.request
import psutil

PI_DASHBOARD_URL = os.getenv("HERMES_DASHBOARD_URL", "http://192.168.4.80:3000/api/ingest/system")
MAC_HOST_IP = os.getenv("MAC_M1_HOST", "192.168.4.46")
INTERVAL_SEC = int(os.getenv("POLL_INTERVAL_SECONDS", "10"))


def get_mac_memory_pressure() -> str:
    try:
        out = subprocess.check_output(["memory_pressure"], text=True, timeout=2)
        if "System-wide memory free percentage" in out:
            for line in out.splitlines():
                if "free percentage" in line:
                    pct = int(line.strip().split(":")[-1].replace("%", "").strip())
                    return "nominal" if pct > 25 else ("warn" if pct > 10 else "critical")
    except Exception:
        pass
    vm = psutil.virtual_memory()
    return "nominal" if vm.percent < 75 else ("warn" if vm.percent < 90 else "critical")


def get_ollama_process_status() -> str:
    for proc in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            name = (proc.info.get("name") or "").lower()
            if "ollama" in name:
                return f"running (PID {proc.info['pid']})"
        except Exception:
            continue
    return "stopped"


def collect_and_push():
    net1 = psutil.net_io_counters()
    time.sleep(1.0)
    net2 = psutil.net_io_counters()

    rx_mbps = round(((net2.bytes_recv - net1.bytes_recv) * 8) / 1_000_000, 3)
    tx_mbps = round(((net2.bytes_sent - net1.bytes_sent) * 8) / 1_000_000, 3)
    vm = psutil.virtual_memory()
    disk = psutil.disk_usage("/")
    load1, load5, load15 = os.getloadavg()

    payload = {
        "node_name": "mac-m1",
        "host_ip": MAC_HOST_IP,
        "cpu_pct": round(psutil.cpu_percent(interval=None), 1),
        "ram_used_gb": round((vm.total - vm.available) / (1024 ** 3), 2),
        "ram_total_gb": round(vm.total / (1024 ** 3), 2),
        "memory_pressure": get_mac_memory_pressure(),
        "disk_used_gb": round(disk.used / (1024 ** 3), 2),
        "disk_total_gb": round(disk.total / (1024 ** 3), 2),
        "net_rx_mbps": rx_mbps,
        "net_tx_mbps": tx_mbps,
        "temp_celsius": None,  # Apple Silicon requires root powermetrics; marked unavailable by default
        "load_avg_1m": round(load1, 2),
        "load_avg_5m": round(load5, 2),
        "load_avg_15m": round(load15, 2),
        "uptime_seconds": int(time.time() - psutil.boot_time()),
        "ollama_process_status": get_ollama_process_status(),
        "gpu_metal_pct": None,
    }

    req = urllib.request.Request(
        PI_DASHBOARD_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        print(f"[Mac M1 Exporter] Pushed metrics -> HTTP {resp.status}")


if __name__ == "__main__":
    print(f"Starting Mac M1 Telemetry Exporter -> {PI_DASHBOARD_URL}")
    while True:
        try:
            collect_and_push()
        except Exception as exc:
            print(f"[Mac M1 Exporter] Push failed: {exc}")
        time.sleep(INTERVAL_SEC)
