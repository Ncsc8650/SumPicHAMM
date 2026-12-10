import json
import threading
import time
from pathlib import Path
from typing import Any, Dict, List

from .config import DATA_DIR

STATS_FILE = DATA_DIR / "usage_stats.json"
MAX_LOGS = 200


class UsageStatsStore:
    """Thread-safe persistent visitor, generation count, and scrollable activity log store."""

    def __init__(self, path: Path = STATS_FILE) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._data: Dict[str, Any] = self._load()

    def _load(self) -> Dict[str, Any]:
        if self._path.exists():
            try:
                raw = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return {
                        "visits": int(raw.get("visits", 0)),
                        "gen_clicks": int(raw.get("gen_clicks", 0)),
                        "completed_jobs": int(raw.get("completed_jobs", 0)),
                        "total_images_processed": int(raw.get("total_images_processed", 0)),
                        "total_frames_created": int(raw.get("total_frames_created", 0)),
                        "logs": list(raw.get("logs", []))[:MAX_LOGS],
                    }
            except Exception:
                pass
        return {
            "visits": 0,
            "gen_clicks": 0,
            "completed_jobs": 0,
            "total_images_processed": 0,
            "total_frames_created": 0,
            "logs": [],
        }

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps(self._data, ensure_ascii=False, indent=2), encoding="utf-8")

    def _append_log(self, event: str, detail: str, status: str = "ok") -> None:
        entry = {
            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            "event": event,
            "detail": detail,
            "status": status,
        }
        logs: List[Dict[str, Any]] = self._data.setdefault("logs", [])
        logs.insert(0, entry)
        if len(logs) > MAX_LOGS:
            self._data["logs"] = logs[:MAX_LOGS]

    def record_visit(self, source: str = "web") -> Dict[str, Any]:
        with self._lock:
            self._data["visits"] = int(self._data.get("visits", 0)) + 1
            self._append_log("เข้าใช้งานเว็บไซต์", f"เปิดหน้าเว็บ ({source})", "visit")
            self._save()
            return self.snapshot()

    def record_gen_start(self, aspect_ratio: str, layout_style: str) -> Dict[str, Any]:
        with self._lock:
            self._data["gen_clicks"] = int(self._data.get("gen_clicks", 0)) + 1
            self._append_log(
                "กด Gen รวมภาพ",
                f"อัตราส่วน {aspect_ratio} · รูปแบบ {layout_style}",
                "run",
            )
            self._save()
            return self.snapshot()

    def record_gen_finish(self, status: str, images_count: int, frames_count: int, aspect_ratio: str) -> None:
        with self._lock:
            if status == "completed":
                self._data["completed_jobs"] = int(self._data.get("completed_jobs", 0)) + 1
            self._data["total_images_processed"] = int(self._data.get("total_images_processed", 0)) + int(images_count)
            self._data["total_frames_created"] = int(self._data.get("total_frames_created", 0)) + int(frames_count)
            label = "สร้างภาพสำเร็จ 100%" if status == "completed" else ("หยุดการทำงาน" if status == "cancelled" else "เกิดข้อผิดพลาด")
            self._append_log(
                label,
                f"{images_count:,} รูป → {frames_count:,} เฟรม ({aspect_ratio})",
                "ok" if status == "completed" else "warn",
            )
            self._save()

    def snapshot(self) -> Dict[str, Any]:
        return {
            "visits": int(self._data.get("visits", 0)),
            "gen_clicks": int(self._data.get("gen_clicks", 0)),
            "completed_jobs": int(self._data.get("completed_jobs", 0)),
            "total_images_processed": int(self._data.get("total_images_processed", 0)),
            "total_frames_created": int(self._data.get("total_frames_created", 0)),
            "logs": list(self._data.get("logs", [])),
        }

    def get_stats(self) -> Dict[str, Any]:
        with self._lock:
            return self.snapshot()
