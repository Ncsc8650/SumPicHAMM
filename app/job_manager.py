import gc
import os
import random
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from .collage_engine import render_collage_frame
from .config import (
    DEFAULT_OUTPUT_DIR,
    MIX_ASPECT_POOL,
    SUPPORTED_EXTENSIONS,
    resolve_canvas_size,
)


def _natural_sort_key(path: Path) -> List[Any]:
    """Natural sort key so img_2.jpg comes before img_10.jpg."""
    parts = re.split(r"(\d+)", str(path).lower())
    return [int(p) if p.isdigit() else p for p in parts]


def scan_images_in_folder(folder: Path, include_subfolders: bool = True) -> List[Path]:
    """Scan folder for supported image files."""
    if not folder.exists() or not folder.is_dir():
        return []
    results: List[Path] = []
    if include_subfolders:
        for root, _, files in os.walk(folder):
            root_path = Path(root)
            for name in files:
                if Path(name).suffix.lower() in SUPPORTED_EXTENSIONS:
                    results.append(root_path / name)
    else:
        for entry in folder.iterdir():
            if entry.is_file() and entry.suffix.lower() in SUPPORTED_EXTENSIONS:
                results.append(entry)
    results.sort(key=_natural_sort_key)
    return results


def partition_into_frames(
    image_paths: List[Path],
    per_frame_mode: str,
    rng: random.Random,
) -> List[List[Path]]:
    """
    Partition all shuffled images into frame batches until 100% of images are assigned.
    per_frame_mode:
      - 'freeform_3_9': freely pick 3..9 images per frame (avoids 1-image tail when possible)
      - 'freeform_3_6': freely pick 3..6 images per frame (larger tiles)
      - 'random_4_9': randomly choose 4 or 9 images per frame
      - 'random_4_6_9': randomly choose 4, 6, or 9 images per frame
      - '3', '4', '6', '9', '12': fixed images per frame
    """
    total = len(image_paths)
    if total == 0:
        return []

    choices_map = {
        "freeform_3_9": [3, 4, 5, 6, 7, 8, 9],
        "freeform_3_6": [3, 4, 5, 6],
        "random_4_9": [4, 9],
        "random_4_6_9": [4, 6, 9],
        "3": [3],
        "4": [4],
        "6": [6],
        "9": [9],
        "12": [12],
    }
    choices = choices_map.get(per_frame_mode, [3, 4, 5, 6, 7, 8, 9])

    batches: List[List[Path]] = []
    idx = 0
    while idx < total:
        remaining = total - idx
        if len(choices) == 1:
            take = min(choices[0], remaining)
        else:
            valid = [c for c in choices if c <= remaining]
            if not valid:
                take = remaining
            else:
                # Avoid leaving a single orphan image on the final frame when multi-choice
                better = [c for c in valid if remaining - c != 1]
                pool = better if better else valid
                take = rng.choice(pool)
        batches.append(image_paths[idx : idx + take])
        idx += take
    return batches


class CollageJobManager:
    """Manages background collage batch execution and live progress state."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None
        self._state: Dict[str, Any] = self._initial_state()

    @staticmethod
    def _initial_state() -> Dict[str, Any]:
        return {
            "job_id": None,
            "status": "idle",  # idle | scanning | running | completed | cancelled | error
            "source_dir": "",
            "output_dir": str(DEFAULT_OUTPUT_DIR),
            "total_images": 0,
            "processed_images": 0,
            "skipped_images": 0,
            "image_percent": 0.0,
            "total_frames": 0,
            "completed_frames": 0,
            "frame_percent": 0.0,
            "current_file": "",
            "latest_output": None,
            "recent_outputs": [],
            "started_at": None,
            "finished_at": None,
            "elapsed_sec": 0.0,
            "eta_sec": None,
            "images_per_sec": 0.0,
            "error_message": None,
            "config": {},
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            snap = dict(self._state)
            snap["recent_outputs"] = list(self._state["recent_outputs"])
            if snap["status"] in ("scanning", "running") and snap["started_at"]:
                elapsed = max(0.1, time.time() - snap["started_at"])
                snap["elapsed_sec"] = round(elapsed, 1)
                done = snap["processed_images"]
                total = snap["total_images"]
                if done > 0 and total > done:
                    rate = done / elapsed
                    snap["images_per_sec"] = round(rate, 2)
                    snap["eta_sec"] = round((total - done) / rate, 1)
                elif done > 0:
                    snap["images_per_sec"] = round(done / elapsed, 2)
                    snap["eta_sec"] = 0.0
            return snap

    def is_running(self) -> bool:
        with self._lock:
            return self._state["status"] in ("scanning", "running")

    def cancel_job(self) -> Dict[str, Any]:
        self._cancel_event.set()
        return self.get_status()

    def start_job(
        self,
        source_dir: str,
        output_dir: str,
        include_subfolders: bool = True,
        order_mode: str = "random",
        per_frame_mode: str = "freeform_3_9",
        layout_style: str = "freeform",
        aspect_ratio: str = "16:9",
        resolution: str = "1080p",
        bg_style: str = "pastel_random",
        fit_mode: str = "contain",
        output_format: str = "png",
        jpg_quality: int = 95,
        sharpen: bool = True,
        add_shadow: bool = True,
        add_border: bool = True,
        workers: int = 4,
        on_finished: Optional[Callable[[str, int, int, str], None]] = None,
    ) -> Dict[str, Any]:
        if self.is_running():
            raise RuntimeError("มีงานกำลังทำงานอยู่ กรุณารอให้เสร็จหรือกดหยุดก่อน")

        src_path = Path(source_dir).expanduser().resolve()
        out_path = Path(output_dir).expanduser().resolve() if output_dir.strip() else DEFAULT_OUTPUT_DIR.resolve()
        if not src_path.exists() or not src_path.is_dir():
            raise ValueError(f"ไม่พบโฟลเดอร์ต้นทาง: {src_path}")

        out_path.mkdir(parents=True, exist_ok=True)
        canvas_size = resolve_canvas_size(aspect_ratio if aspect_ratio != "random_mix" else "16:9", resolution)
        safe_workers = max(1, min(8, int(workers)))
        job_id = f"job_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"

        self._cancel_event.clear()
        with self._lock:
            self._state = self._initial_state()
            self._state.update(
                {
                    "job_id": job_id,
                    "status": "scanning",
                    "source_dir": str(src_path),
                    "output_dir": str(out_path),
                    "started_at": time.time(),
                    "config": {
                        "include_subfolders": include_subfolders,
                        "order_mode": order_mode,
                        "per_frame_mode": per_frame_mode,
                        "layout_style": layout_style,
                        "aspect_ratio": aspect_ratio,
                        "resolution": resolution,
                        "canvas_size": list(canvas_size),
                        "bg_style": bg_style,
                        "fit_mode": fit_mode,
                        "output_format": output_format,
                        "jpg_quality": jpg_quality,
                        "sharpen": sharpen,
                        "add_shadow": add_shadow,
                        "add_border": add_border,
                        "workers": safe_workers,
                    },
                }
            )

        self._worker_thread = threading.Thread(
            target=self._run_job,
            args=(
                job_id,
                src_path,
                out_path,
                include_subfolders,
                order_mode,
                per_frame_mode,
                layout_style,
                aspect_ratio,
                resolution,
                bg_style,
                fit_mode,
                output_format,
                jpg_quality,
                sharpen,
                add_shadow,
                add_border,
                safe_workers,
                on_finished,
            ),
            daemon=True,
        )
        self._worker_thread.start()
        return self.get_status()

    def _run_job(
        self,
        job_id: str,
        src_path: Path,
        out_path: Path,
        include_subfolders: bool,
        order_mode: str,
        per_frame_mode: str,
        layout_style: str,
        aspect_ratio: str,
        resolution: str,
        bg_style: str,
        fit_mode: str,
        output_format: str,
        jpg_quality: int,
        sharpen: bool,
        add_shadow: bool,
        add_border: bool,
        workers: int,
        on_finished: Optional[Callable[[str, int, int, str], None]] = None,
    ) -> None:
        try:
            images = scan_images_in_folder(src_path, include_subfolders=include_subfolders)
            if not images:
                with self._lock:
                    self._state["status"] = "error"
                    self._state["error_message"] = "ไม่พบไฟล์ภาพ (.jpg, .png, .webp, .bmp) ในโฟลเดอร์ที่เลือก"
                    self._state["finished_at"] = time.time()
                return

            master_rng = random.Random()
            if order_mode != "sequential":
                master_rng.shuffle(images)
            batches = partition_into_frames(images, per_frame_mode=per_frame_mode, rng=master_rng)
            total_images = len(images)
            total_frames = len(batches)
            ext = "jpg" if output_format.lower() in ("jpg", "jpeg") else "png"
            prefix = f"sumpic_{time.strftime('%Y%m%d_%H%M%S')}"

            with self._lock:
                self._state["status"] = "running"
                self._state["total_images"] = total_images
                self._state["total_frames"] = total_frames

            def on_image_done(img_path: Path, ok: bool) -> None:
                with self._lock:
                    self._state["processed_images"] += 1
                    if not ok:
                        self._state["skipped_images"] += 1
                    self._state["current_file"] = img_path.name
                    done = self._state["processed_images"]
                    self._state["image_percent"] = round((done / total_images) * 100.0, 1)

            def process_one_frame(frame_idx: int, batch: List[Path]) -> Dict[str, Any]:
                if self._cancel_event.is_set():
                    return {"cancelled": True}
                filename = f"{prefix}_{frame_idx + 1:04d}.{ext}"
                out_file = out_path / filename
                frame_rng = random.Random(master_rng.randint(0, 2**31 - 1) ^ frame_idx)
                frame_ar = frame_rng.choice(MIX_ASPECT_POOL) if aspect_ratio == "random_mix" else aspect_ratio
                frame_canvas = resolve_canvas_size(frame_ar, resolution)
                used, skipped, bg_rgb = render_collage_frame(
                    image_paths=batch,
                    output_path=out_file,
                    canvas_size=frame_canvas,
                    bg_style=bg_style,
                    layout_style=layout_style,
                    fit_mode=fit_mode,
                    sharpen=sharpen,
                    add_shadow=add_shadow,
                    add_border=add_border,
                    output_format=ext,
                    jpg_quality=jpg_quality,
                    rng=frame_rng,
                    on_image_done=on_image_done,
                )
                bg_hex = "#{:02x}{:02x}{:02x}".format(*bg_rgb)
                return {
                    "cancelled": False,
                    "frame_index": frame_idx + 1,
                    "filename": filename,
                    "path": str(out_file),
                    "image_count": used,
                    "skipped": skipped,
                    "bg_hex": bg_hex,
                    "aspect_ratio": frame_ar,
                }

            with ThreadPoolExecutor(max_workers=workers) as pool:
                pending = []
                for idx, batch in enumerate(batches):
                    if self._cancel_event.is_set():
                        break
                    pending.append(pool.submit(process_one_frame, idx, batch))

                for fut in as_completed(pending):
                    res = fut.result()
                    if res.get("cancelled"):
                        continue
                    with self._lock:
                        self._state["completed_frames"] += 1
                        cf = self._state["completed_frames"]
                        self._state["frame_percent"] = round((cf / total_frames) * 100.0, 1)
                        self._state["latest_output"] = res
                        self._state["recent_outputs"].insert(0, res)
                        if len(self._state["recent_outputs"]) > 12:
                            self._state["recent_outputs"] = self._state["recent_outputs"][:12]
                    if res["frame_index"] % 20 == 0:
                        gc.collect()

            finished = time.time()
            with self._lock:
                elapsed = max(0.1, finished - (self._state["started_at"] or finished))
                self._state["elapsed_sec"] = round(elapsed, 1)
                self._state["eta_sec"] = 0.0
                if self._state["processed_images"] > 0:
                    self._state["images_per_sec"] = round(self._state["processed_images"] / elapsed, 2)
                self._state["finished_at"] = finished
                if self._cancel_event.is_set():
                    self._state["status"] = "cancelled"
                else:
                    self._state["image_percent"] = 100.0
                    self._state["frame_percent"] = 100.0
                    self._state["status"] = "completed"
                final_status = self._state["status"]
                final_imgs = self._state["processed_images"]
                final_frames = self._state["completed_frames"]
            if on_finished is not None:
                on_finished(final_status, final_imgs, final_frames, aspect_ratio)
        except Exception as exc:
            with self._lock:
                self._state["status"] = "error"
                self._state["error_message"] = str(exc)
                self._state["finished_at"] = time.time()
            if on_finished is not None:
                on_finished("error", 0, 0, aspect_ratio)
        finally:
            gc.collect()
