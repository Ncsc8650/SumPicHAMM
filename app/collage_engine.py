import colorsys
import math
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, List, Optional, Tuple

from PIL import Image, ImageDraw, ImageFilter, ImageOps

# Curated soft pastel palettes + dynamic HSV pastel generator
CURATED_PASTELS: List[Tuple[int, int, int]] = [
    (252, 228, 236),  # Blush Rose
    (227, 242, 253),  # Baby Blue
    (232, 245, 233),  # Mint Leaf
    (243, 229, 245),  # Lavender Mist
    (255, 243, 224),  # Soft Peach
    (255, 249, 196),  # Butter Cream
    (224, 247, 250),  # Aqua Sky
    (251, 233, 231),  # Coral Milk
    (237, 231, 246),  # Periwinkle
    (241, 248, 233),  # Sage Cream
    (255, 235, 238),  # Strawberry Milk
    (232, 234, 246),  # Soft Indigo
]


@dataclass
class LoadedImage:
    path: Path
    image: Image.Image
    aspect: float


@dataclass
class BSPNode:
    """Binary space partition node for aspect-aware freeform collage layout."""
    split: Optional[str] = None  # "H" (left|right), "V" (top/bottom), or None (leaf)
    item_idx: Optional[int] = None
    left: Optional["BSPNode"] = None
    right: Optional["BSPNode"] = None
    ideal_ar: float = 1.0


def random_pastel_rgb(rng: random.Random) -> Tuple[int, int, int]:
    """Generate a soft, aesthetically pleasing pastel RGB color."""
    if rng.random() < 0.45:
        base = rng.choice(CURATED_PASTELS)
        return tuple(max(195, min(252, c + rng.randint(-6, 6))) for c in base)  # type: ignore[return-value]
    h = rng.random()
    s = rng.uniform(0.16, 0.38)
    v = rng.uniform(0.90, 0.98)
    r, g, b = colorsys.hsv_to_rgb(h, s, v)
    return (int(r * 255), int(g * 255), int(b * 255))


def create_pastel_background(
    width: int,
    height: int,
    bg_style: str,
    rng: random.Random,
) -> Tuple[Image.Image, Tuple[int, int, int]]:
    """Create a 16:9 pastel background (solid or soft multi-corner gradient)."""
    c1 = random_pastel_rgb(rng)
    if bg_style != "gradient":
        return Image.new("RGBA", (width, height), c1 + (255,)), c1

    c2 = random_pastel_rgb(rng)
    if sum(abs(a - b) for a, b in zip(c1, c2)) < 25:
        h, _, _ = colorsys.rgb_to_hsv(c1[0] / 255.0, c1[1] / 255.0, c1[2] / 255.0)
        h2 = (h + rng.uniform(0.12, 0.32)) % 1.0
        r2, g2, b2 = colorsys.hsv_to_rgb(h2, rng.uniform(0.18, 0.36), rng.uniform(0.90, 0.97))
        c2 = (int(r2 * 255), int(g2 * 255), int(b2 * 255))

    c3 = tuple((a + b) // 2 for a, b in zip(c1, c2))
    tiny = Image.new("RGBA", (2, 2))
    tiny.putpixel((0, 0), c1 + (255,))
    tiny.putpixel((1, 0), c3 + (255,))
    tiny.putpixel((0, 1), c3 + (255,))
    tiny.putpixel((1, 1), c2 + (255,))
    bg = tiny.resize((width, height), Image.Resampling.BICUBIC)
    return bg, c1


def compute_grid_rows(n: int, target_ar: float = 16 / 9) -> List[int]:
    """Return images-per-row distribution adapted to the canvas aspect ratio."""
    if 1.4 <= target_ar <= 2.1:
        mapping = {
            1: [1], 2: [2], 3: [3], 4: [2, 2], 5: [3, 2],
            6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [3, 3, 3],
            10: [4, 3, 3], 11: [4, 4, 3], 12: [4, 4, 4],
        }
        if n in mapping:
            return mapping[n]
    elif target_ar < 0.78:
        # Tall vertical canvas (9:16, 2:3, 3:4): prefer more rows than columns
        mapping_tall = {
            1: [1], 2: [1, 1], 3: [1, 1, 1], 4: [2, 2], 5: [2, 2, 1],
            6: [2, 2, 2], 7: [2, 3, 2], 8: [2, 2, 2, 2], 9: [3, 3, 3],
        }
        if n in mapping_tall:
            return mapping_tall[n]

    cols = max(1, round(math.sqrt(n * max(0.35, target_ar))))
    cols = min(n, cols)
    rows = max(1, math.ceil(n / cols))
    dist: List[int] = []
    remaining = n
    for r in range(rows):
        left_rows = rows - r
        take = math.ceil(remaining / left_rows)
        dist.append(take)
        remaining -= take
    return dist


def _make_leaf(idx: int, aspect: float) -> BSPNode:
    return BSPNode(split=None, item_idx=idx, ideal_ar=max(0.25, min(4.0, aspect)))


def _combine_h(left: BSPNode, right: BSPNode) -> BSPNode:
    return BSPNode(split="H", left=left, right=right, ideal_ar=left.ideal_ar + right.ideal_ar)


def _combine_v(top: BSPNode, bottom: BSPNode) -> BSPNode:
    denom = (1.0 / max(0.2, top.ideal_ar)) + (1.0 / max(0.2, bottom.ideal_ar))
    return BSPNode(split="V", left=top, right=bottom, ideal_ar=1.0 / denom)


def _row_node(indices: List[int], aspects: List[float]) -> BSPNode:
    node = _make_leaf(indices[0], aspects[indices[0]])
    for idx in indices[1:]:
        node = _combine_h(node, _make_leaf(idx, aspects[idx]))
    return node


def _col_node(indices: List[int], aspects: List[float]) -> BSPNode:
    node = _make_leaf(indices[0], aspects[indices[0]])
    for idx in indices[1:]:
        node = _combine_v(node, _make_leaf(idx, aspects[idx]))
    return node


def _random_bsp(indices: List[int], aspects: List[float], rng: random.Random, target_ar: float = 1.78) -> BSPNode:
    n = len(indices)
    if n == 1:
        return _make_leaf(indices[0], aspects[indices[0]])
    if n == 2:
        a, b = _make_leaf(indices[0], aspects[indices[0]]), _make_leaf(indices[1], aspects[indices[1]])
        if target_ar < 0.85:
            # Tall canvas: prefer vertical stacking unless both are very tall
            return _combine_v(a, b) if rng.random() < 0.75 else _combine_h(a, b)
        if aspects[indices[0]] < 0.95 and aspects[indices[1]] < 0.95:
            return _combine_h(a, b) if rng.random() < 0.85 else _combine_v(a, b)
        return _combine_h(a, b) if rng.random() < 0.55 else _combine_v(a, b)

    split_at = rng.randint(1, n - 1)
    left_node = _random_bsp(indices[:split_at], aspects, rng, target_ar)
    right_node = _random_bsp(indices[split_at:], aspects, rng, target_ar)
    # Bias split direction to steer combined aspect ratio closer to target_ar
    ar_h = left_node.ideal_ar + right_node.ideal_ar
    ar_v = 1.0 / ((1.0 / max(0.2, left_node.ideal_ar)) + (1.0 / max(0.2, right_node.ideal_ar)))
    if abs(ar_h - target_ar) < abs(ar_v - target_ar) - 0.12:
        return _combine_h(left_node, right_node) if rng.random() < 0.82 else _combine_v(left_node, right_node)
    if abs(ar_v - target_ar) < abs(ar_h - target_ar) - 0.12:
        return _combine_v(left_node, right_node) if rng.random() < 0.82 else _combine_h(left_node, right_node)
    return _combine_h(left_node, right_node) if rng.random() < 0.5 else _combine_v(left_node, right_node)


def _layout_rects(
    node: BSPNode,
    x: int,
    y: int,
    w: int,
    h: int,
    gap: int,
    out: List[Tuple[int, int, int, int, int]],
) -> None:
    if node.split is None and node.item_idx is not None:
        out.append((node.item_idx, x, y, max(24, w), max(24, h)))
        return

    assert node.left is not None and node.right is not None
    if node.split == "H":
        total_ar = max(0.1, node.left.ideal_ar + node.right.ideal_ar)
        ratio = max(0.22, min(0.78, node.left.ideal_ar / total_ar))
        avail_w = max(48, w - gap)
        w1 = max(24, int(round(avail_w * ratio)))
        w2 = max(24, avail_w - w1)
        _layout_rects(node.left, x, y, w1, h, gap, out)
        _layout_rects(node.right, x + w1 + gap, y, w2, h, gap, out)
    else:
        inv1 = 1.0 / max(0.2, node.left.ideal_ar)
        inv2 = 1.0 / max(0.2, node.right.ideal_ar)
        ratio = max(0.22, min(0.78, inv1 / (inv1 + inv2)))
        avail_h = max(48, h - gap)
        h1 = max(24, int(round(avail_h * ratio)))
        h2 = max(24, avail_h - h1)
        _layout_rects(node.left, x, y, w, h1, gap, out)
        _layout_rects(node.right, x, y + h1 + gap, w, h2, gap, out)


def _score_rects(
    rects: List[Tuple[int, int, int, int, int]],
    aspects: List[float],
    canvas_area: float,
    fit_mode: str,
) -> float:
    """Score layout by total visible photo area + balance so portraits & landscapes stay large and full."""
    total_photo_area = 0.0
    min_dim = 10_000.0
    for idx, _, _, sw, sh in rects:
        ar = aspects[idx]
        if fit_mode == "cover":
            pw, ph = float(sw), float(sh)
        else:
            if sw / max(1, sh) > ar:
                ph = float(sh)
                pw = ph * ar
            else:
                pw = float(sw)
                ph = pw / max(0.1, ar)
        total_photo_area += pw * ph
        min_dim = min(min_dim, pw, ph)

    fill_ratio = total_photo_area / max(1.0, canvas_area)
    tiny_penalty = 0.0 if min_dim >= 150 else (150.0 - min_dim) * 0.002
    return fill_ratio - tiny_penalty


def build_freeform_slots(
    aspects: List[float],
    usable_x: int,
    usable_y: int,
    usable_w: int,
    usable_h: int,
    gap: int,
    fit_mode: str,
    rng: random.Random,
) -> List[Tuple[int, int, int, int, int]]:
    """
    Generate aspect-aware freeform slots for `len(aspects)` images inside the 16:9 area.
    Supports mixed portrait + landscape (e.g., 1 tall portrait + 2 stacked landscapes,
    3 portraits side-by-side, organic BSP splits) while keeping images crisp and full.
    """
    n = len(aspects)
    if n == 0:
        return []
    if n == 1:
        return [(0, usable_x, usable_y, usable_w, usable_h)]

    target_ar = usable_w / max(1, usable_h)
    candidates: List[BSPNode] = []
    base_indices = list(range(n))

    # 1. Single horizontal row (great for wide canvases) or single column (great for tall 9:16!)
    if n <= 4:
        candidates.append(_row_node(base_indices, aspects))
        candidates.append(_col_node(base_indices, aspects))

    # 2. Classic asymmetric portrait+landscape combos for 3-5 images
    portraits = [i for i, a in enumerate(aspects) if a < 0.92]
    non_portraits = [i for i, a in enumerate(aspects) if a >= 0.92]
    if portraits and non_portraits:
        p0 = portraits[0]
        rest = [i for i in base_indices if i != p0]
        if len(rest) == 2:
            candidates.append(_combine_h(_make_leaf(p0, aspects[p0]), _col_node(rest, aspects)))
            candidates.append(_combine_h(_col_node(rest, aspects), _make_leaf(p0, aspects[p0])))
        elif len(rest) >= 3:
            candidates.append(_combine_h(_make_leaf(p0, aspects[p0]), _random_bsp(rest, aspects, rng, target_ar)))
            candidates.append(_combine_h(_random_bsp(rest, aspects, rng, target_ar), _make_leaf(p0, aspects[p0])))
        # On tall canvases, also try wide landscape top/bottom + portraits side-by-side
        l0 = non_portraits[0]
        rest_l = [i for i in base_indices if i != l0]
        if len(rest_l) >= 2:
            candidates.append(_combine_v(_make_leaf(l0, aspects[l0]), _row_node(rest_l, aspects)))
            candidates.append(_combine_v(_row_node(rest_l, aspects), _make_leaf(l0, aspects[l0])))

    # 3. 2-row justified splits (split images into 2 rows)
    if n >= 3:
        for _ in range(12):
            perm = base_indices[:]
            rng.shuffle(perm)
            split_k = rng.randint(1, n - 1)
            candidates.append(_combine_v(_row_node(perm[:split_k], aspects), _row_node(perm[split_k:], aspects)))

    # 4. 3-row justified splits for larger counts
    if n >= 5:
        for _ in range(10):
            perm = base_indices[:]
            rng.shuffle(perm)
            c1 = rng.randint(1, n - 2)
            c2 = rng.randint(c1 + 1, n - 1)
            top2 = _combine_v(_row_node(perm[:c1], aspects), _row_node(perm[c1:c2], aspects))
            candidates.append(_combine_v(top2, _row_node(perm[c2:], aspects)))

    # 5. Randomized aspect-aware BSP trees steered to target_ar
    for _ in range(60):
        perm = base_indices[:]
        rng.shuffle(perm)
        candidates.append(_random_bsp(perm, aspects, rng, target_ar))

    canvas_area = float(usable_w * usable_h)
    scored: List[Tuple[float, List[Tuple[int, int, int, int, int]]]] = []
    for tree in candidates:
        rects: List[Tuple[int, int, int, int, int]] = []
        _layout_rects(tree, usable_x, usable_y, usable_w, usable_h, gap, rects)
        sc = _score_rects(rects, aspects, canvas_area, fit_mode)
        scored.append((sc, rects))

    scored.sort(key=lambda item: item[0], reverse=True)
    # Pick randomly among top 3 so consecutive frames keep rich visual variety
    top_k = min(3, len(scored))
    best_score = scored[0][0]
    pool = [rects for sc, rects in scored[:top_k] if sc >= best_score - 0.06]
    return rng.choice(pool) if pool else scored[0][1]


def build_grid_slots(
    n: int,
    usable_x: int,
    usable_y: int,
    usable_w: int,
    usable_h: int,
    gap: int,
) -> List[Tuple[int, int, int, int, int]]:
    """Classic symmetric centered-row grid layout."""
    if n <= 0:
        return []
    row_counts = compute_grid_rows(n, usable_w / max(1, usable_h))
    num_rows = len(row_counts)
    cell_h = max(32, (usable_h - gap * max(0, num_rows - 1)) // num_rows)

    rects: List[Tuple[int, int, int, int, int]] = []
    idx = 0
    for r_idx, cols_in_row in enumerate(row_counts):
        cell_w = max(32, (usable_w - gap * max(0, cols_in_row - 1)) // cols_in_row)
        row_total_w = cols_in_row * cell_w + gap * max(0, cols_in_row - 1)
        row_start_x = usable_x + (usable_w - row_total_w) // 2
        row_y = usable_y + r_idx * (cell_h + gap)
        for c_idx in range(cols_in_row):
            if idx >= n:
                break
            cell_x = row_start_x + c_idx * (cell_w + gap)
            rects.append((idx, cell_x, row_y, cell_w, cell_h))
            idx += 1
    return rects


def _rounded_mask(size: Tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    if radius <= 0:
        mask.paste(255, (0, 0, size[0], size[1]))
        return mask
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return mask


def _render_tile_from_loaded(
    img: Image.Image,
    cell_w: int,
    cell_h: int,
    fit_mode: str,
    sharpen: bool,
    corner_radius: int,
    border_px: int,
) -> Image.Image:
    """Resize loaded RGBA image sharply into its slot and stylize with rounded border."""
    inner_w = max(16, cell_w - border_px * 2)
    inner_h = max(16, cell_h - border_px * 2)

    if fit_mode == "cover":
        fitted = ImageOps.fit(
            img,
            (inner_w, inner_h),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5),
        )
    else:
        fitted = ImageOps.contain(
            img,
            (inner_w, inner_h),
            method=Image.Resampling.LANCZOS,
        )

    if sharpen:
        rgb_part = fitted.convert("RGB").filter(
            ImageFilter.UnsharpMask(radius=0.8, percent=40, threshold=2)
        )
        if fitted.mode == "RGBA":
            alpha = fitted.getchannel("A")
            fitted = rgb_part.convert("RGBA")
            fitted.putalpha(alpha)
        else:
            fitted = rgb_part.convert("RGBA")

    tile_w = fitted.width + border_px * 2
    tile_h = fitted.height + border_px * 2
    radius = min(corner_radius, tile_w // 8, tile_h // 8)

    card = Image.new("RGBA", (tile_w, tile_h), (255, 255, 255, 255) if border_px > 0 else (0, 0, 0, 0))
    if border_px > 0:
        inner_radius = max(0, radius - max(1, border_px // 2))
        if inner_radius > 0:
            photo_mask = _rounded_mask(fitted.size, inner_radius)
            card.paste(fitted, (border_px, border_px), photo_mask)
        else:
            card.paste(fitted, (border_px, border_px), fitted)
        card_mask = _rounded_mask((tile_w, tile_h), radius)
        card.putalpha(card_mask)
    else:
        if radius > 0:
            photo_mask = _rounded_mask(fitted.size, radius)
            fitted.putalpha(photo_mask)
        card = fitted

    return card


def render_collage_frame(
    image_paths: List[Path],
    output_path: Path,
    canvas_size: Tuple[int, int] = (1920, 1080),
    bg_style: str = "pastel_random",
    layout_style: str = "freeform",
    fit_mode: str = "contain",
    sharpen: bool = True,
    add_shadow: bool = True,
    add_border: bool = True,
    output_format: str = "png",
    jpg_quality: int = 95,
    rng: Optional[random.Random] = None,
    on_image_done: Optional[Callable[[Path, bool], None]] = None,
) -> Tuple[int, int, Tuple[int, int, int]]:
    """
    Render one 16:9 collage image from `image_paths` and save to `output_path`.
    Returns (used_count, skipped_count, primary_bg_rgb).
    """
    local_rng = rng or random.Random()
    width, height = canvas_size

    style_key = "gradient" if bg_style == "pastel_gradient" else "solid"
    canvas, bg_rgb = create_pastel_background(width, height, style_key, local_rng)

    loaded: List[LoadedImage] = []
    skipped_count = 0

    for img_path in image_paths:
        try:
            with Image.open(img_path) as raw:
                im = ImageOps.exif_transpose(raw)
                im = im.convert("RGBA")
                ar = im.width / max(1, im.height)
                loaded.append(LoadedImage(path=img_path, image=im, aspect=ar))
        except Exception:
            skipped_count += 1
            if on_image_done:
                on_image_done(img_path, False)

    if not loaded:
        return 0, skipped_count, bg_rgb

    margin_x = int(width * 0.026)
    margin_y = int(height * 0.030)
    usable_w = width - 2 * margin_x
    usable_h = height - 2 * margin_y
    gap = int(min(width, height) * 0.016)
    border_px = max(2, int(min(width, height) * 0.004)) if add_border else 0
    corner_radius = max(8, int(min(width, height) * 0.013))

    if layout_style == "grid":
        slots = build_grid_slots(len(loaded), margin_x, margin_y, usable_w, usable_h, gap)
    else:
        aspects = [item.aspect for item in loaded]
        slots = build_freeform_slots(aspects, margin_x, margin_y, usable_w, usable_h, gap, fit_mode, local_rng)

    shadow_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0)) if add_shadow else None
    cards_to_paste: List[Tuple[Image.Image, int, int]] = []
    used_count = 0

    try:
        for idx, cell_x, cell_y, cell_w, cell_h in slots:
            item = loaded[idx]
            tile = _render_tile_from_loaded(
                img=item.image,
                cell_w=cell_w,
                cell_h=cell_h,
                fit_mode=fit_mode,
                sharpen=sharpen,
                corner_radius=corner_radius,
                border_px=border_px,
            )
            used_count += 1
            if on_image_done:
                on_image_done(item.path, True)

            paste_x = cell_x + (cell_w - tile.width) // 2
            paste_y = cell_y + (cell_h - tile.height) // 2

            if shadow_layer is not None:
                shadow_offset = max(4, int(min(width, height) * 0.006))
                s_rect = Image.new("RGBA", tile.size, (35, 30, 55, 52))
                s_rect.putalpha(tile.getchannel("A").point(lambda a: int(a * 0.22)))
                shadow_layer.paste(s_rect, (paste_x + shadow_offset, paste_y + shadow_offset), s_rect)

            cards_to_paste.append((tile, paste_x, paste_y))

        if shadow_layer is not None and cards_to_paste:
            blur_r = max(4, int(min(width, height) * 0.009))
            shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=blur_r))
            canvas = Image.alpha_composite(canvas, shadow_layer)

        for tile, px, py in cards_to_paste:
            canvas.paste(tile, (px, py), tile)

        output_path.parent.mkdir(parents=True, exist_ok=True)
        fmt = output_format.lower().strip()
        if fmt in ("jpg", "jpeg"):
            canvas.convert("RGB").save(output_path, format="JPEG", quality=jpg_quality, optimize=True)
        else:
            canvas.convert("RGB").save(output_path, format="PNG", compress_level=4)
    finally:
        for item in loaded:
            try:
                item.image.close()
            except Exception:
                pass

    return used_count, skipped_count, bg_rgb
