"""Brand logos: the pictures a person uploads, and the settings that place one on a clip.

Every logo belongs to one account. The file lives in users/<uid>/logos, and the database row only records what it
is, so a query for one person's logos can never reach another's. Placement is stored as percentages of the frame,
which is why the same settings look the same in the browser preview and in the FFmpeg export at 1080x1920.

For export the logo is pre-composited with Pillow (border, rounded corners, shadow, rotation, opacity) into one
transparent PNG. FFmpeg then only has to overlay that PNG at a position, which keeps the maths identical to the
canvas preview: what the person moves on screen is exactly where the pixels land.
"""
import hashlib
import io
import math
import re
import secrets
import threading
import time
from pathlib import Path

import sqlalchemy as sa

from . import config, ctx, db

MAX_BYTES = 5 * 1024 * 1024          # 5 MB, checked here as well as in the browser
MAX_SIDE = 4096
MAGIC = {b"\x89PNG\r\n\x1a\n": ("png", "image/png"),
         b"\xff\xd8\xff": ("jpg", "image/jpeg"),
         b"RIFF": ("webp", "image/webp")}          # RIFF is checked further: it also covers wav and avi
SVG_HEAD = re.compile(rb"^\s*(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)*<svg[\s>]", re.I | re.S)
COLOR = re.compile(r"^[0-9A-Fa-f]{6}$")
ID_RE = re.compile(r"^lg_[a-f0-9]{16}$")

_lock = threading.RLock()

DEFAULTS = {"id": "", "x": 50.0, "y": 12.0, "w": 22.0, "rotation": 0.0, "opacity": 1.0,
            "border": {"on": False, "color": "FFFFFF", "px": 4, "radius": 16},
            "shadow": False, "range": {"mode": "all", "start": 0.0, "end": 0.0}, "safe": True}


# ---------------------------------------------------------------- where the files live
def _dir(uid: str | None = None) -> Path:
    d = config.user_dir(uid or ctx.uid()) / "logos"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _row(uid: str, lid: str):
    with db.engine.connect() as c:
        return c.execute(sa.select(db.brand_logos).where(db.brand_logos.c.user_id == uid,
                                                         db.brand_logos.c.id == lid)).first()


def _public(r) -> dict:
    return {"id": r.id, "name": r.name, "mime": r.mime, "width": r.width, "height": r.height,
            "bytes": r.bytes, "default": bool(r.is_default), "created_at": r.created_at}


# ---------------------------------------------------------------- upload
def _kind(data: bytes) -> tuple:
    for head, (ext, mime) in MAGIC.items():
        if data.startswith(head):
            if ext == "webp" and data[8:12] != b"WEBP":
                continue
            return ext, mime
    if SVG_HEAD.match(data[:4000]):
        return "svg", "image/svg+xml"
    return "", ""


def _size(data: bytes, kind: str) -> tuple:
    if kind == "svg":
        head = data[:4000].decode("utf-8", "ignore")
        w = re.search(r'\bwidth\s*=\s*["\']([\d.]+)', head)
        h = re.search(r'\bheight\s*=\s*["\']([\d.]+)', head)
        if w and h:
            return int(float(w.group(1))), int(float(h.group(1)))
        vb = re.search(r'viewBox\s*=\s*["\']\s*[-\d.]+[,\s]+[-\d.]+[,\s]+([\d.]+)[,\s]+([\d.]+)', head)
        return (int(float(vb.group(1))), int(float(vb.group(2)))) if vb else (0, 0)
    from PIL import Image
    with Image.open(io.BytesIO(data)) as im:
        return im.width, im.height


def add(uid: str, filename: str, data: bytes, name: str = "") -> dict:
    if not data:
        raise ValueError("That file is empty.")
    if len(data) > MAX_BYTES:
        raise ValueError("That logo is larger than 5 MB. Use a smaller file.")
    kind, mime = _kind(data)
    if not kind:
        raise ValueError("Use a PNG, JPG, WebP or SVG image.")
    try:
        width, height = _size(data, kind)
    except Exception:  # noqa: BLE001
        raise ValueError("That image could not be read. Try another file.")
    if width > MAX_SIDE or height > MAX_SIDE:
        raise ValueError(f"That image is {width}×{height}. The longest side may be {MAX_SIDE} pixels.")
    lid = "lg_" + secrets.token_hex(8)
    fname = f"{lid}.{kind}"
    path = _dir(uid) / fname
    path.write_bytes(data)
    clean = re.sub(r"[^\w .()-]+", "", (name or Path(filename or "").stem or "Logo").strip())[:120] or "Logo"
    with _lock, db.engine.begin() as c:
        first = c.execute(sa.select(sa.func.count()).select_from(db.brand_logos)
                          .where(db.brand_logos.c.user_id == uid)).scalar() == 0
        c.execute(db.brand_logos.insert().values(id=lid, user_id=uid, name=clean, file=fname, mime=mime,
                                                 width=width, height=height, bytes=len(data),
                                                 is_default=first, created_at=time.time()))
    return _public(_row(uid, lid))


def list_all(uid: str) -> list:
    with db.engine.connect() as c:
        rows = c.execute(sa.select(db.brand_logos).where(db.brand_logos.c.user_id == uid)
                         .order_by(db.brand_logos.c.created_at.desc())).all()
    return [_public(r) for r in rows]


def get(uid: str, lid: str):
    return _row(uid, lid) if ID_RE.fullmatch(lid or "") else None


def set_default(uid: str, lid: str) -> dict:
    r = get(uid, lid)
    if not r:
        raise ValueError("That logo no longer exists.")
    with db.engine.begin() as c:
        c.execute(db.brand_logos.update().where(db.brand_logos.c.user_id == uid).values(is_default=False))
        c.execute(db.brand_logos.update().where(db.brand_logos.c.user_id == uid,
                                                db.brand_logos.c.id == lid).values(is_default=True))
    return _public(_row(uid, lid))


def remove(uid: str, lid: str) -> bool:
    r = get(uid, lid)
    if not r:
        return False
    try:
        (_dir(uid) / r.file).unlink()
    except OSError:
        pass
    with db.engine.begin() as c:
        c.execute(db.brand_logos.delete().where(db.brand_logos.c.user_id == uid, db.brand_logos.c.id == lid))
    left = list_all(uid)
    if left and not any(x["default"] for x in left):
        set_default(uid, left[0]["id"])
    return True


def file_path(uid: str, lid: str) -> Path | None:
    r = get(uid, lid)
    if not r:
        return None
    p = _dir(uid) / r.file
    return p if p.is_file() else None


# ---------------------------------------------------------------- placement settings
def clean(d) -> dict:
    """Normalise a placement from the browser. Unknown keys are dropped, numbers are kept in range."""
    d = d if isinstance(d, dict) else {}
    out = dict(DEFAULTS)
    out["border"] = dict(DEFAULTS["border"])
    out["range"] = dict(DEFAULTS["range"])
    lid = str(d.get("id") or "")
    out["id"] = lid if ID_RE.fullmatch(lid) else ""
    for k in ("x", "y"):
        try:
            out[k] = round(max(0.0, min(100.0, float(d.get(k, DEFAULTS[k])))), 2)
        except (TypeError, ValueError):
            pass
    try:
        out["w"] = round(max(4.0, min(80.0, float(d.get("w", DEFAULTS["w"])))), 2)
    except (TypeError, ValueError):
        pass
    try:
        out["rotation"] = round(max(-180.0, min(180.0, float(d.get("rotation", 0)))), 1)
    except (TypeError, ValueError):
        pass
    try:
        out["opacity"] = round(max(0.0, min(1.0, float(d.get("opacity", 1)))), 2)
    except (TypeError, ValueError):
        pass
    b = d.get("border") if isinstance(d.get("border"), dict) else {}
    out["border"]["on"] = bool(b.get("on"))
    col = str(b.get("color") or "FFFFFF").lstrip("#").upper()
    out["border"]["color"] = col if COLOR.fullmatch(col) else "FFFFFF"
    for k, hi in (("px", 40), ("radius", 120)):
        try:
            out["border"][k] = int(max(0, min(hi, float(b.get(k, DEFAULTS["border"][k])))))
        except (TypeError, ValueError):
            pass
    out["shadow"] = bool(d.get("shadow"))
    out["safe"] = bool(d.get("safe", True))
    r = d.get("range") if isinstance(d.get("range"), dict) else {}
    out["range"]["mode"] = "custom" if r.get("mode") == "custom" else "all"
    for k in ("start", "end"):
        try:
            out["range"][k] = round(max(0.0, float(r.get(k, 0))), 2)
        except (TypeError, ValueError):
            pass
    if out["range"]["end"] <= out["range"]["start"]:
        out["range"]["mode"] = "all"
    return out


# ---------------------------------------------------------------- the brand kit's own defaults
def _brand_file(uid: str) -> Path:
    return config.user_dir(uid) / "brand.json"


def brand(uid: str) -> dict:
    import json
    try:
        got = json.loads(_brand_file(uid).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        got = {}
    return {"logo": clean(got.get("logo")), "apply_all": bool(got.get("apply_all"))}


def save_brand(uid: str, patch: dict) -> dict:
    import json
    cur = brand(uid)
    if "logo" in patch:
        cur["logo"] = clean(patch["logo"])
    if "apply_all" in patch:
        cur["apply_all"] = bool(patch["apply_all"])
    f = _brand_file(uid)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(cur, indent=1), encoding="utf-8")
    tmp.replace(f)
    return cur


# ---------------------------------------------------------------- compositing for the export
def compose(uid: str, settings: dict, frame_w: int = 1080) -> tuple:
    """The logo as one RGBA image, already bordered, rounded, shadowed, rotated and faded. Returns (image, w, h)
    or (None, 0, 0) when there is no logo. This is what FFmpeg overlays, so the preview and the export agree."""
    from PIL import Image, ImageDraw, ImageFilter

    st = clean(settings)
    if not st["id"]:
        return None, 0, 0
    path = file_path(uid, st["id"])
    if not path:
        raise ValueError("That logo was deleted. Pick another one in the Brand kit.")
    if path.suffix.lower() == ".svg":
        try:
            import cairosvg                    # optional: only needed to burn an SVG into a server-made clip
        except ImportError:
            raise ValueError("This logo is an SVG. Upload a PNG version to burn it into server-made clips "
                             "(the browser editor can still export it).")
        png = cairosvg.svg2png(url=str(path), output_width=max(1, int(frame_w * st["w"] / 100)))
        src = Image.open(io.BytesIO(png)).convert("RGBA")
    else:
        src = Image.open(path).convert("RGBA")

    target_w = max(16, int(round(frame_w * st["w"] / 100)))
    target_h = max(1, int(round(src.height * target_w / max(1, src.width))))
    img = src.resize((target_w, target_h), Image.LANCZOS)

    b = st["border"]
    px = b["px"] if b["on"] else 0
    radius = b["radius"] if b["on"] else 0
    pad = px + (24 if st["shadow"] else 0)          # room for the shadow, which is blurred outwards
    canvas = Image.new("RGBA", (target_w + 2 * pad, target_h + 2 * pad), (0, 0, 0, 0))

    def rounded(size, fill, r):
        layer = Image.new("RGBA", size, (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        d.rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=max(0, min(r, min(size) // 2)), fill=fill)
        return layer

    if st["shadow"]:
        sh = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(sh)
        off = max(4, target_w // 40)
        d.rounded_rectangle((pad + off, pad + off, pad + target_w + off, pad + target_h + off),
                            radius=max(0, min(radius + px, min(target_w, target_h) // 2)), fill=(0, 0, 0, 150))
        canvas.alpha_composite(sh.filter(ImageFilter.GaussianBlur(max(6, target_w // 35))))

    if b["on"]:
        colour = tuple(int(b["color"][i:i + 2], 16) for i in (0, 2, 4)) + (255,)
        plate = rounded((target_w + 2 * px, target_h + 2 * px), colour, radius + px)
        canvas.alpha_composite(plate, (pad - px, pad - px))
        mask = rounded((target_w, target_h), (255, 255, 255, 255), radius)
        logo = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
        logo.paste(img, (0, 0), mask)
        canvas.alpha_composite(logo, (pad, pad))
    else:
        canvas.alpha_composite(img, (pad, pad))

    if abs(st["rotation"]) > 0.01:
        canvas = canvas.rotate(-st["rotation"], expand=True, resample=Image.BICUBIC)
    if st["opacity"] < 1:
        a = canvas.getchannel("A").point(lambda v: int(v * st["opacity"]))
        canvas.putalpha(a)
    return canvas, canvas.width, canvas.height


def overlay_xy(settings: dict, img_w: int, img_h: int, frame_w: int, frame_h: int) -> tuple:
    """Where the composed image's top-left corner goes, so its centre sits where the preview put it."""
    st = clean(settings)
    x = int(round(st["x"] / 100 * frame_w - img_w / 2))
    y = int(round(st["y"] / 100 * frame_h - img_h / 2))
    x = max(-img_w, min(frame_w, x))         # allow it to hang off the edge, never to fly away
    y = max(-img_h, min(frame_h, y))
    return x, y


def fingerprint(settings: dict) -> str:
    """A short value that changes when the logo settings change, used to avoid recompositing the same PNG."""
    import json
    return hashlib.sha256(json.dumps(clean(settings), sort_keys=True).encode()).hexdigest()[:16]
