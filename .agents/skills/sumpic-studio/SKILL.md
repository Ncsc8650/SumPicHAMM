---
name: sumpic-studio
description: Architecture guide and runbook for SumPic Studio (D:\aigemini\sumpic, port 8775) — high-volume multi-aspect (16:9, 9:16, 4:3, 3:4, 1:1, 4:5, 3:2, 2:3, 21:9, random_mix) freeform & grid random pastel image collage generator with live dual-scale progress, CPU/RAM/HDD-SSD telemetry, drag-and-drop batch staging, GitHub Pages mobile/browser edition, and n8n/FlowForge JSON integrations.
---

# SumPic Studio (`D:\aigemini\sumpic`, Port `8775`)

## Overview
- **Purpose:** Randomly shuffle and combine large volumes of images (500–1,000+ files) into crisp collage frames across **10 aspect ratio modes** (`16:9`, `9:16`, `4:3`, `3:4`, `1:1`, `4:5`, `3:2`, `2:3`, `21:9`, `random_mix`) across HD / 2K / 4K resolution tiers with randomized pastel backgrounds (`solid` or `gradient`) until **100%** of input images are consumed.
- **Aspect-Aware Freeform Layout (`freeform`, default):** Uses recursive Binary Space Partitioning (BSP) + asymmetric portrait/landscape templates + justified rows dynamically tuned to the chosen canvas `target_ar` (`usable_w / usable_h`) so portrait photos stay full vertical height and landscape photos stay full horizontal width without forced cropping. Also supports `grid` mode.
- **Per-Frame Mode & Order:** `order_mode`: `random` (default, shuffles all images) or `sequential` (natural numeric filename sort). `per_frame_mode`: `freeform_3_9` (default, freely picks 3–9 images avoiding 1-image orphan tails), `freeform_3_6`, `random_4_9`, `random_4_6_9`, or fixed `3`/`4`/`6`/`9`.
- **Live Telemetry:** Real-time CPU %, RAM % (`Used/Total GB`), Disk % + Read/Write MB/s + Free GB, App RAM MB, plus dual progress bars (`processed_images / total_images` and `completed_frames / total_frames`), speed (`images/sec`), and ETA.

## Key Files
- `app/config.py` — `ASPECT_PRESETS`, `MIX_ASPECT_POOL`, `resolve_canvas_size(aspect_ratio, resolution)`.
- `app/main.py` — FastAPI server (port `8775`), native folder picker (`/api/browse-folder`), batched drag-and-drop upload (`/api/upload-batch`), job control, preview serving.
- `app/collage_engine.py` — Aspect-aware freeform BSP & grid layout engine, pastel color generator, EXIF auto-orientation, LANCZOS resampling, subtle UnsharpMask, rounded corners, and soft drop shadows.
- `app/job_manager.py` — Shuffles all images, partitions into frames, executes concurrently via `ThreadPoolExecutor`, tracks live progress and recent outputs.
- `app/system_monitor.py` — `psutil`-based CPU, RAM, and Drive/Disk I/O telemetry.
- `app/usage_stats.py` — Thread-safe persistent visitor count, Gen clicks, completed jobs, and scrollable activity log store (`data/usage_stats.json`).
- `static/index.html`, `static/styles.css`, `static/app.js` — Clean Thai dark-mode dashboard (Full FastAPI local edition) with top-right collapsible Stats Log drawer and sticky animated PromptPay footer.
- `docs/index.html`, `docs/styles.css`, `docs/app.js`, `docs/manifest.webmanifest` — Browser-only HTML5 Canvas edition deployed to GitHub Pages (`https://ncsc8650.github.io/SumPicHAMM/`), including mobile responsive layout, strict in-app WebView gate/redirect (LINE `?openExternalBrowser=1`, Facebook/IG/TikTok/Android WebView generic default-browser intent, iOS `x-safari-https://`), direct folder/image-by-image saving (no ZIP), Web Share API album saving, top-right clickable Global/Local Stats Log drawer (`abacus.jasoncameron.dev` + `localStorage`), and always-on-top animated PromptPay coffee footer.
- `integrations/` — `manifest.json`, `n8n_sumpic_workflow.json`, `flowforge_node.json`.
- `start_sumpic.bat` — One-click Windows launcher.
- `scripts/make_icon.py`, `scripts/create_desktop_shortcut.ps1` — Generates `static/sumpic.ico` & creates Desktop shortcut `SumPic Studio.lnk`.
- `backup_portable.py` — Portable ZIP packager (excludes `.venv`, `outputs`, `data`, `backups`).

## Running
```bat
D:\aigemini\sumpic\start_sumpic.bat
```
Local UI: `http://127.0.0.1:8775` | Swagger: `http://127.0.0.1:8775/docs` | Web: `https://ncsc8650.github.io/SumPicHAMM/`
