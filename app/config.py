from pathlib import Path
from typing import Dict, Tuple

APP_NAME = "SumPic Studio"
APP_VERSION = "1.2.0"
APP_PORT = 8775

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
STAGED_UPLOAD_DIR = DATA_DIR / "staged_uploads"
DEFAULT_OUTPUT_DIR = BASE_DIR / "outputs"
STATIC_DIR = BASE_DIR / "static"
INTEGRATIONS_DIR = BASE_DIR / "integrations"

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}

# Aspect ratio -> resolution tier -> (width, height)
ASPECT_PRESETS: Dict[str, Dict[str, Tuple[int, int]]] = {
    "16:9": {"1080p": (1920, 1080), "1440p": (2560, 1440), "4k": (3840, 2160)},
    "9:16": {"1080p": (1080, 1920), "1440p": (1440, 2560), "4k": (2160, 3840)},
    "4:3": {"1080p": (1600, 1200), "1440p": (2160, 1620), "4k": (3200, 2400)},
    "3:4": {"1080p": (1200, 1600), "1440p": (1620, 2160), "4k": (2400, 3200)},
    "1:1": {"1080p": (1440, 1440), "1440p": (1920, 1920), "4k": (2880, 2880)},
    "4:5": {"1080p": (1280, 1600), "1440p": (1600, 2000), "4k": (2400, 3000)},
    "3:2": {"1080p": (1800, 1200), "1440p": (2400, 1600), "4k": (3600, 2400)},
    "2:3": {"1080p": (1200, 1800), "1440p": (1600, 2400), "4k": (2400, 3600)},
    "21:9": {"1080p": (2520, 1080), "1440p": (3360, 1440), "4k": (5040, 2160)},
}

MIX_ASPECT_POOL = ("16:9", "9:16", "4:3", "3:4", "1:1", "4:5", "3:2", "2:3")

# Backward-compatible 16:9 alias
RESOLUTION_PRESETS = ASPECT_PRESETS["16:9"]


def resolve_canvas_size(aspect_ratio: str, resolution: str) -> Tuple[int, int]:
    tier = resolution if resolution in ("1080p", "1440p", "4k") else "1080p"
    table = ASPECT_PRESETS.get(aspect_ratio, ASPECT_PRESETS["16:9"])
    return table[tier]


for _d in (DATA_DIR, STAGED_UPLOAD_DIR, DEFAULT_OUTPUT_DIR, STATIC_DIR, INTEGRATIONS_DIR):
    _d.mkdir(parents=True, exist_ok=True)
