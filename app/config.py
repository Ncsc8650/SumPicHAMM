from pathlib import Path

APP_NAME = "SumPic Studio"
APP_VERSION = "1.0.0"
APP_PORT = 8775

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
STAGED_UPLOAD_DIR = DATA_DIR / "staged_uploads"
DEFAULT_OUTPUT_DIR = BASE_DIR / "outputs"
STATIC_DIR = BASE_DIR / "static"
INTEGRATIONS_DIR = BASE_DIR / "integrations"

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}

RESOLUTION_PRESETS = {
    "1080p": (1920, 1080),
    "1440p": (2560, 1440),
    "4k": (3840, 2160),
}

for _d in (DATA_DIR, STAGED_UPLOAD_DIR, DEFAULT_OUTPUT_DIR, STATIC_DIR, INTEGRATIONS_DIR):
    _d.mkdir(parents=True, exist_ok=True)
