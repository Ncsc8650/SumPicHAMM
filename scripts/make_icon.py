from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = Path(__file__).resolve().parent.parent
OUT_ICO = BASE_DIR / "static" / "sumpic.ico"
OUT_PNG = BASE_DIR / "static" / "sumpic_icon.png"


def build_icon() -> None:
    size = 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded dark studio outer badge with pastel gradient-inspired border
    pad = 20
    radius = 112
    draw.rounded_rectangle(
        [(pad, pad), (size - pad, size - pad)],
        radius=radius,
        fill=(18, 22, 34, 255),
        outline=(165, 180, 252, 255),
        width=14,
    )

    # Inner pastel 16:9 canvas card
    card_x1, card_y1 = 62, 108
    card_x2, card_y2 = size - 62, size - 108
    draw.rounded_rectangle(
        [(card_x1, card_y1), (card_x2, card_y2)],
        radius=36,
        fill=(252, 228, 236, 255),  # Soft pastel blush
        outline=(255, 255, 255, 240),
        width=6,
    )

    # Asymmetric freeform collage tiles inside the 16:9 pastel card:
    # Tall portrait tile on left + 2 stacked landscape tiles on right
    draw.rounded_rectangle(
        [(84, 130), (222, 382)],
        radius=20,
        fill=(147, 197, 253, 255),  # Pastel baby blue
        outline=(255, 255, 255, 255),
        width=6,
    )
    draw.rounded_rectangle(
        [(238, 130), (428, 248)],
        radius=20,
        fill=(167, 243, 208, 255),  # Pastel mint
        outline=(255, 255, 255, 255),
        width=6,
    )
    draw.rounded_rectangle(
        [(238, 264), (428, 382)],
        radius=20,
        fill=(253, 230, 138, 255),  # Pastel buttercream
        outline=(255, 255, 255, 255),
        width=6,
    )

    # Top "SUMPIC 16:9" pill label
    font_candidates = [
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/tahomabd.ttf",
    ]
    font_path = next((p for p in font_candidates if Path(p).exists()), None)
    font = ImageFont.truetype(font_path, 36) if font_path else ImageFont.load_default()
    label = "SUMPIC 16:9"
    bbox = draw.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text(((size - tw) / 2, 424), label, fill=(224, 231, 255, 255), font=font)

    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT_PNG, format="PNG")
    img.save(
        OUT_ICO,
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
    )
    print(f"Created icon: {OUT_ICO}")


if __name__ == "__main__":
    build_icon()
