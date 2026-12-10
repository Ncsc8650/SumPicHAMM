import zipfile
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
BACKUP_DIR = BASE_DIR / "backups"
EXCLUDE_DIRS = {".venv", "__pycache__", "backups", "outputs", "data"}


def create_portable_zip() -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    zip_path = BACKUP_DIR / f"sumpic_portable_{ts}.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for item in BASE_DIR.rglob("*"):
            if any(part in EXCLUDE_DIRS for part in item.relative_to(BASE_DIR).parts):
                continue
            if item.is_file():
                zf.write(item, item.relative_to(BASE_DIR))
    return zip_path


if __name__ == "__main__":
    out = create_portable_zip()
    print(f"Created backup: {out}")
