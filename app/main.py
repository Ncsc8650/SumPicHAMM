import os
import shutil
import subprocess
import sys
import uuid
from io import BytesIO
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

from .config import (
    APP_NAME,
    APP_PORT,
    APP_VERSION,
    DEFAULT_OUTPUT_DIR,
    STAGED_UPLOAD_DIR,
    STATIC_DIR,
    SUPPORTED_EXTENSIONS,
)
from .job_manager import CollageJobManager, scan_images_in_folder
from .system_monitor import SystemMonitor
from .usage_stats import UsageStatsStore

app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    description="Random Multi-Aspect Pastel Collage Generator with Live Progress & System Telemetry",
)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

monitor = SystemMonitor()
job_manager = CollageJobManager()
stats_store = UsageStatsStore()


class FolderRequest(BaseModel):
    path: str
    include_subfolders: bool = True


class OpenFolderRequest(BaseModel):
    path: str


class BrowseFolderRequest(BaseModel):
    title: str = "เลือกโฟลเดอร์"
    initial_dir: Optional[str] = None


class StartJobRequest(BaseModel):
    source_dir: str
    output_dir: str = str(DEFAULT_OUTPUT_DIR)
    include_subfolders: bool = True
    order_mode: str = "random"
    per_frame_mode: str = "freeform_3_9"
    layout_style: str = "freeform"
    aspect_ratio: str = "16:9"
    resolution: str = "1080p"
    bg_style: str = "pastel_random"
    fit_mode: str = "contain"
    output_format: str = "png"
    jpg_quality: int = 95
    sharpen: bool = True
    add_shadow: bool = True
    add_border: bool = True
    workers: int = 4


@app.get("/")
def serve_ui():
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        return JSONResponse({"error": "index.html not found"}, status_code=404)
    return FileResponse(str(index_file))


@app.get("/health")
def health():
    return {
        "status": "ok",
        "app": APP_NAME,
        "version": APP_VERSION,
        "port": APP_PORT,
        "default_output_dir": str(DEFAULT_OUTPUT_DIR),
    }


@app.get("/manifest")
def manifest():
    return {
        "service": "sumpic_studio",
        "name": APP_NAME,
        "version": APP_VERSION,
        "port": APP_PORT,
        "base_url": f"http://127.0.0.1:{APP_PORT}",
        "endpoints": {
            "health": "/health",
            "system_metrics": "/api/system/metrics",
            "scan_folder": "/api/scan-folder",
            "upload_batch": "/api/upload-batch",
            "start_job": "/api/jobs/start",
            "job_status": "/api/jobs/status",
            "cancel_job": "/api/jobs/cancel",
        },
    }


@app.get("/api/system/metrics")
def get_system_metrics(output_dir: Optional[str] = None):
    target = output_dir or job_manager.get_status().get("output_dir")
    return monitor.get_metrics(target_output_dir=target)


@app.get("/api/stats")
def get_usage_stats():
    return stats_store.get_stats()


@app.post("/api/stats/visit")
def record_visit():
    return stats_store.record_visit(source="local-ui")


@app.post("/api/browse-folder")
def browse_folder(req: BrowseFolderRequest):
    """Open native Windows folder picker dialog cleanly in a separate Python subprocess."""
    initial = req.initial_dir if req.initial_dir and Path(req.initial_dir).exists() else str(DEFAULT_OUTPUT_DIR.parent)
    script = (
        "import tkinter as tk; from tkinter import filedialog; "
        "root = tk.Tk(); root.withdraw(); root.attributes('-topmost', True); "
        f"p = filedialog.askdirectory(title={req.title!r}, initialdir={initial!r}); "
        "print(p or '')"
    )
    try:
        proc = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            timeout=120,
        )
        chosen = proc.stdout.strip()
        return {"path": chosen or None, "cancelled": not bool(chosen)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้: {exc}")


@app.post("/api/open-folder")
def open_folder(req: OpenFolderRequest):
    target = Path(req.path).expanduser().resolve()
    target.mkdir(parents=True, exist_ok=True)
    try:
        os.startfile(str(target))  # type: ignore[attr-defined]
        return {"ok": True, "path": str(target)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ไม่สามารถเปิดโฟลเดอร์ได้: {exc}")


@app.post("/api/scan-folder")
def scan_folder(req: FolderRequest):
    folder = Path(req.path).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        raise HTTPException(status_code=400, detail=f"ไม่พบโฟลเดอร์: {folder}")
    images = scan_images_in_folder(folder, include_subfolders=req.include_subfolders)
    total = len(images)
    return {
        "path": str(folder),
        "total_images": total,
        "sample_names": [p.name for p in images[:6]],
    }


@app.post("/api/upload-batch")
async def upload_batch(
    session_id: str = Form(default=""),
    files: List[UploadFile] = File(...),
):
    """Receive batched drag-and-drop images so 500-1000+ images can be staged without crashing the browser."""
    sid = session_id.strip() or f"drop_{uuid.uuid4().hex[:10]}"
    safe_sid = "".join(ch for ch in sid if ch.isalnum() or ch in ("_", "-"))
    if not safe_sid:
        safe_sid = f"drop_{uuid.uuid4().hex[:10]}"

    target_dir = STAGED_UPLOAD_DIR / safe_sid
    target_dir.mkdir(parents=True, exist_ok=True)

    saved_count = 0
    for up in files:
        orig_name = Path(up.filename or "image.png").name
        ext = Path(orig_name).suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            continue
        unique_name = f"{uuid.uuid4().hex[:8]}_{orig_name}"
        dest = target_dir / unique_name
        content = await up.read()
        dest.write_bytes(content)
        saved_count += 1

    total_in_session = len(scan_images_in_folder(target_dir, include_subfolders=False))
    return {
        "session_id": safe_sid,
        "staged_dir": str(target_dir),
        "saved_in_batch": saved_count,
        "total_images": total_in_session,
    }


@app.post("/api/clear-staged")
def clear_staged(session_id: str = Form(default="")):
    if session_id.strip():
        safe_sid = "".join(ch for ch in session_id if ch.isalnum() or ch in ("_", "-"))
        target = STAGED_UPLOAD_DIR / safe_sid
        if target.exists() and target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
    else:
        for child in STAGED_UPLOAD_DIR.iterdir():
            if child.is_dir():
                shutil.rmtree(child, ignore_errors=True)
    return {"ok": True}


@app.post("/api/jobs/start")
def start_job(req: StartJobRequest):
    try:
        res = job_manager.start_job(
            source_dir=req.source_dir,
            output_dir=req.output_dir,
            include_subfolders=req.include_subfolders,
            order_mode=req.order_mode,
            per_frame_mode=req.per_frame_mode,
            layout_style=req.layout_style,
            aspect_ratio=req.aspect_ratio,
            resolution=req.resolution,
            bg_style=req.bg_style,
            fit_mode=req.fit_mode,
            output_format=req.output_format,
            jpg_quality=req.jpg_quality,
            sharpen=req.sharpen,
            add_shadow=req.add_shadow,
            add_border=req.add_border,
            workers=req.workers,
            on_finished=stats_store.record_gen_finish,
        )
        stats_store.record_gen_start(req.aspect_ratio, req.layout_style)
        return res
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/jobs/cancel")
def cancel_job():
    return job_manager.cancel_job()


@app.get("/api/jobs/status")
def get_job_status():
    status = job_manager.get_status()
    metrics = monitor.get_metrics(target_output_dir=status.get("output_dir"))
    return {
        "job": status,
        "system": metrics,
    }


@app.get("/api/preview")
def preview_output(path: str = Query(...), thumb: int = Query(0)):
    file_path = Path(path).resolve()
    status = job_manager.get_status()
    allowed_roots = [DEFAULT_OUTPUT_DIR.resolve()]
    if status.get("output_dir"):
        allowed_roots.append(Path(status["output_dir"]).resolve())

    if not any(file_path == root or root in file_path.parents for root in allowed_roots):
        raise HTTPException(status_code=403, detail="Access denied")
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    if thumb:
        try:
            with Image.open(file_path) as im:
                im.thumbnail((640, 360), Image.Resampling.BILINEAR)
                buf = BytesIO()
                im.convert("RGB").save(buf, format="JPEG", quality=82)
                return Response(content=buf.getvalue(), media_type="image/jpeg")
        except Exception:
            pass
    return FileResponse(str(file_path))
