import os
import shutil
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    import psutil
except ImportError:
    psutil = None

from .config import BASE_DIR


class SystemMonitor:
    """Real-time CPU, RAM, and Disk telemetry monitor (1.0s cache)."""

    def __init__(self) -> None:
        self._last_sample_ts: float = 0.0
        self._last_disk_io = None
        self._last_disk_ts: float = 0.0
        self._cache: Optional[Dict[str, Any]] = None
        self._process = psutil.Process(os.getpid()) if psutil is not None else None
        if psutil is not None:
            try:
                psutil.cpu_percent(interval=None)
                self._last_disk_io = psutil.disk_io_counters()
                self._last_disk_ts = time.perf_counter()
            except Exception:
                pass

    @staticmethod
    def _level(pct: float) -> str:
        if pct >= 85.0:
            return "heavy"
        if pct >= 65.0:
            return "medium"
        return "normal"

    def get_metrics(self, target_output_dir: Optional[str] = None) -> Dict[str, Any]:
        now = time.perf_counter()
        if self._cache is not None and (now - self._last_sample_ts) < 1.0:
            return self._cache

        if psutil is None:
            return {
                "ts": time.time(),
                "psutil_available": False,
                "cpu_percent": 0.0,
                "cpu_cores": os.cpu_count() or 1,
                "cpu_level": "normal",
                "ram_percent": 0.0,
                "ram_used_gb": 0.0,
                "ram_total_gb": 0.0,
                "ram_level": "normal",
                "disk": {"drive": "DISK", "percent": 0.0, "used_gb": 0.0, "free_gb": 0.0, "total_gb": 0.0, "level": "normal"},
                "disk_io": {"read_mb_s": 0.0, "write_mb_s": 0.0, "active_percent": 0.0, "level": "normal"},
                "drives": [],
                "app_ram_mb": 0.0,
            }

        cpu_pct = round(float(psutil.cpu_percent(interval=None)), 1)
        cpu_cores = psutil.cpu_count(logical=True) or os.cpu_count() or 1

        vm = psutil.virtual_memory()
        ram_pct = round(float(vm.percent), 1)
        ram_used_gb = round(vm.used / (1024 ** 3), 2)
        ram_total_gb = round(vm.total / (1024 ** 3), 2)

        app_ram_mb = 0.0
        if self._process is not None:
            try:
                app_ram_mb = round(self._process.memory_info().rss / (1024 * 1024), 1)
            except Exception:
                pass

        # Target drive preference (output folder drive -> BASE_DIR drive)
        preferred_drive = ""
        if target_output_dir:
            try:
                preferred_drive = Path(target_output_dir).drive.upper()
            except Exception:
                preferred_drive = ""
        if not preferred_drive:
            preferred_drive = Path(BASE_DIR).drive.upper()

        drives: List[Dict[str, Any]] = []
        seen_mounts = set()
        primary_drive: Optional[Dict[str, Any]] = None

        try:
            partitions = psutil.disk_partitions(all=False)
        except Exception:
            partitions = []

        for p in partitions:
            mount = p.mountpoint
            if not mount or mount in seen_mounts:
                continue
            if "cdrom" in (p.opts or "").lower() or not p.fstype:
                continue
            seen_mounts.add(mount)
            try:
                usage = psutil.disk_usage(mount)
                info = {
                    "drive": mount.rstrip("\\"),
                    "mount": mount,
                    "percent": round(float(usage.percent), 1),
                    "used_gb": round(usage.used / (1024 ** 3), 1),
                    "free_gb": round(usage.free / (1024 ** 3), 1),
                    "total_gb": round(usage.total / (1024 ** 3), 1),
                    "level": self._level(float(usage.percent)),
                }
                drives.append(info)
                if preferred_drive and mount.upper().startswith(preferred_drive):
                    primary_drive = info
            except Exception:
                continue

        if primary_drive is None:
            if drives:
                primary_drive = drives[0]
            else:
                du = shutil.disk_usage(str(BASE_DIR))
                pct = round((du.used / du.total) * 100.0, 1) if du.total else 0.0
                primary_drive = {
                    "drive": preferred_drive or "DISK",
                    "mount": str(BASE_DIR),
                    "percent": pct,
                    "used_gb": round(du.used / (1024 ** 3), 1),
                    "free_gb": round(du.free / (1024 ** 3), 1),
                    "total_gb": round(du.total / (1024 ** 3), 1),
                    "level": self._level(pct),
                }
                drives.append(primary_drive)

        read_mb_s = 0.0
        write_mb_s = 0.0
        disk_active_pct = 0.0
        try:
            cur_io = psutil.disk_io_counters()
            dt = now - self._last_disk_ts
            if cur_io and self._last_disk_io and dt > 0.1:
                d_read = max(0, cur_io.read_bytes - self._last_disk_io.read_bytes)
                d_write = max(0, cur_io.write_bytes - self._last_disk_io.write_bytes)
                read_mb_s = round((d_read / dt) / (1024 * 1024), 2)
                write_mb_s = round((d_write / dt) / (1024 * 1024), 2)
                d_busy_ms = max(
                    0,
                    (getattr(cur_io, "read_time", 0) - getattr(self._last_disk_io, "read_time", 0))
                    + (getattr(cur_io, "write_time", 0) - getattr(self._last_disk_io, "write_time", 0)),
                )
                disk_active_pct = round(min(100.0, (d_busy_ms / (dt * 1000.0)) * 100.0), 1)
                self._last_disk_io = cur_io
                self._last_disk_ts = now
        except Exception:
            pass

        result = {
            "ts": time.time(),
            "psutil_available": True,
            "cpu_percent": cpu_pct,
            "cpu_cores": cpu_cores,
            "cpu_level": self._level(cpu_pct),
            "ram_percent": ram_pct,
            "ram_used_gb": ram_used_gb,
            "ram_total_gb": ram_total_gb,
            "ram_level": self._level(ram_pct),
            "disk": primary_drive,
            "disk_io": {
                "read_mb_s": read_mb_s,
                "write_mb_s": write_mb_s,
                "active_percent": disk_active_pct,
                "level": self._level(disk_active_pct),
            },
            "drives": drives,
            "app_ram_mb": app_ram_mb,
        }
        self._cache = result
        self._last_sample_ts = now
        return result
