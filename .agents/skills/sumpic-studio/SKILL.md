---
name: sumpic-studio
description: Architecture guide and runbook for SumPic Studio (D:\aigemini\sumpic, port 8775) — high-volume 16:9 aspect-aware freeform & grid random pastel image collage generator with live dual-scale progress, CPU/RAM/HDD-SSD telemetry, drag-and-drop batch staging, native Windows folder picker, and n8n/FlowForge JSON integrations.
---

# SumPic Studio (`D:\aigemini\sumpic`, Port `8775`)

## Overview
- **Purpose:** Randomly shuffle and combine large volumes of images (500–1,000+ files) into crisp **16:9** collage frames (`1920×1080`, `2560×1440`, `3840×2160`) with randomized pastel backgrounds (`solid` or `gradient`) until **100%** of input images are consumed.
- **Aspect-Aware Freeform Layout (`freeform`, default):** Uses recursive Binary Space Partitioning (BSP) + asymmetric portrait/landscape templates + justified rows so portrait photos stay full vertical height and landscape photos stay full horizontal width (e.g., 1 tall portrait + 2 stacked landscapes, 3 consecutive portraits side-by-side, or organic 3–9 photo mosaics) without rigid equal-square grids or forced cropping. Also supports classic `grid` mode.
- **Per-Frame Mode:** `freeform_3_9` (default, freely picks 3–9 images avoiding 1-image orphan tails), `freeform_3_6`, `random_4_9`, `random_4_6_9`, or fixed `3`/`4`/`6`/`9`.
- **Live Telemetry:** Real-time CPU %, RAM % (`Used/Total GB`), Disk % + Read/Write MB/s + Free GB, App RAM MB, plus dual progress bars (`processed_images / total_images` and `completed_frames / total_frames`), speed (`images/sec`), and ETA.

## Key Files
- `app/main.py` — FastAPI server (port `8775`), native folder picker (`/api/browse-folder`), batched drag-and-drop upload (`/api/upload-batch`), job control, preview serving.
- `app/collage_engine.py` — Aspect-aware freeform BSP & grid layout engine, pastel color generator, EXIF auto-orientation, LANCZOS resampling, subtle UnsharpMask, rounded corners, and soft drop shadows.
- `app/job_manager.py` — Shuffles all images, partitions into frames, executes concurrently via `ThreadPoolExecutor`, tracks live progress and recent outputs.
- `app/system_monitor.py` — `psutil`-based CPU, RAM, and Drive/Disk I/O telemetry.
- `static/index.html`, `static/styles.css`, `static/app.js` — Clean Thai dark-mode dashboard (Full FastAPI local edition).
- `docs/index.html`, `docs/styles.css`, `docs/app.js`, `docs/manifest.webmanifest` — Browser-only HTML5 Canvas edition deployed to GitHub Pages (`https://ncsc8650.github.io/SumPicHAMM/`), including mobile responsive layout, in-app browser escape (LINE/FB -> mobile browser), zero-dependency ZIP batch saver, and Web Share API support.
- `integrations/` — `manifest.json`, `n8n_sumpic_workflow.json`, `flowforge_node.json`.
- `start_sumpic.bat` — One-click Windows launcher.
- `scripts/make_icon.py`, `scripts/create_desktop_shortcut.ps1` — Generates `static/sumpic.ico` & creates Desktop shortcut `SumPic Studio.lnk`.
- `backup_portable.py` — Portable ZIP packager (excludes `.venv`, `outputs`, `data`, `backups`).

## Running
```bat
D:\aigemini\sumpic\start_sumpic.bat
```
UI: `http://127.0.0.1:8775` | Swagger: `http://127.0.0.1:8775/docs`
