#!/usr/bin/env python3
"""Generate public/og.png (1200x630) from the same live payload the page uses.

Nothing is invented: every figure on the card is read out of the API payload.
Run: python3 scripts/make_og.py
"""
import json
import os
import subprocess
import sys
from typing import Any

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = os.path.join(ROOT, "public", "fonts")
OUT = os.path.join(ROOT, "public", "og.png")

# Brand palette
GROUND = (18, 16, 14)
MAROON = (58, 20, 32)
PANEL = (34, 30, 26)
LINE = (69, 62, 55)
CREAM = (239, 233, 226)
PAPER = (255, 246, 232)
MUTED = (176, 167, 157)
MAGENTA = (231, 64, 121)
SALMON = (217, 160, 151)

W, H = 1200, 630


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def load_payload() -> dict[str, Any]:
    """Ask the deployed/rebuilt handler for a fresh snapshot (no browser involved)."""
    if len(sys.argv) > 1 and os.path.exists(sys.argv[1]):
        with open(sys.argv[1]) as f:
            return json.load(f)
    script = (
        "import('./api/data.js').then(async (m) => {"
        "const res = { setHeader(){}, status(c){this.c=c;return this}, json(b){this.b=b;return this} };"
        "await m.default({query:{}}, res);"
        "if (!res.b) { console.error('no payload'); process.exit(1); }"
        "process.stdout.write(JSON.stringify(res.b));"
        "});"
    )
    out = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, timeout=180)
    if out.returncode != 0:
        raise SystemExit("handler failed: " + (out.stderr or "")[:500])
    return json.loads(out.stdout)


def usd(units: Any) -> float:
    return float(units or 0) / 1e6


def money(v: float) -> str:
    if v >= 1_000_000:
        return f"${v/1_000_000:.1f}M"
    if v >= 1000:
        return f"${v/1000:.1f}K"
    if v >= 1:
        return f"${v:.0f}" if v >= 100 else f"${v:.2f}".rstrip("0").rstrip(".")
    return "$0"


def text_w(d: ImageDraw.ImageDraw, s: str, f: ImageFont.FreeTypeFont) -> float:
    return d.textlength(s, font=f)


BOXES: list[tuple[str, tuple[float, float, float, float]]] = []


def put(d: ImageDraw.ImageDraw, xy, s: str, f, fill):
    """Draw text and remember its box, so overlaps are caught by measurement."""
    d.text(xy, s, font=f, fill=fill)
    l, t, r, b = d.textbbox(xy, s, font=f)
    BOXES.append((s, (l, t, r, b)))
    return (l, t, r, b)


def check_boxes() -> None:
    """Fail loudly if any two pieces of text overlap: this box cannot see the image."""
    bad = []
    for i in range(len(BOXES)):
        for j in range(i + 1, len(BOXES)):
            a, b = BOXES[i][1], BOXES[j][1]
            if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                bad.append((BOXES[i][0][:30], BOXES[j][0][:30], a, b))
    for s1, s2, a, b in bad:
        print(f"OVERLAP: {s1!r} {a} vs {s2!r} {b}")
    if bad:
        raise SystemExit(f"{len(bad)} overlapping text blocks")
    off = [(s, bx) for s, bx in BOXES if bx[0] < 0 or bx[1] < 0 or bx[2] > W or bx[3] > H]
    for s, bx in off:
        print(f"OFF-CANVAS: {s!r} {bx}")
    if off:
        raise SystemExit(f"{len(off)} text blocks outside the canvas")
    print(f"layout ok: {len(BOXES)} blocks, no overlaps, all inside {W}x{H}")


def main() -> None:
    payload = load_payload()
    c = payload["chains"]["4217"]  # Tempo is the chain with the concentration story
    b = payload["chains"]["8453"]

    img = Image.new("RGB", (W, H), GROUND)
    d = ImageDraw.Draw(img)

    # maroon glow, top right
    glow = Image.new("RGB", (W, H), GROUND)
    gd = ImageDraw.Draw(glow)
    for i in range(240, 0, -4):
        a = i / 240
        gd.ellipse([W - 260 - i * 2.6, -260 - i * 1.2, W + 200 + i * 1.4, 60 + i * 1.6],
                   fill=(int(MAROON[0] * a + GROUND[0] * (1 - a)),
                         int(MAROON[1] * a + GROUND[1] * (1 - a)),
                         int(MAROON[2] * a + GROUND[2] * (1 - a))))
    img = Image.blend(img, glow, 0.55)
    d = ImageDraw.Draw(img)

    serif = os.path.join(ROOT, "public", "fonts", "InstrumentSerif-400.woff2")
    # Pillow cannot read woff2; use the original kit TTFs for image work.
    kit = os.environ.get("KIT_DIR") or os.path.expanduser("/tmp/mv/kit")
    serif_r = font(os.path.join(kit, "InstrumentSerif-Regular.ttf"), 62)
    serif_i = font(os.path.join(kit, "InstrumentSerif-Italic.ttf"), 62)
    mono = font(os.path.join(kit, "DepartureMono-Regular.otf"), 19)
    mono_s = font(os.path.join(kit, "DepartureMono-Regular.otf"), 15)
    sans = font(os.path.join(kit, "InterTight-Variable.ttf"), 22)

    pad = 56

    # lockup, top left
    lock = Image.open(os.path.join(ROOT, "public", "taskmarket-lockup.png")).convert("RGBA")
    lock = lock.resize((int(lock.width * 30 / lock.height), 30), Image.LANCZOS)
    img.paste(lock, (pad, 48), lock)

    # data-as-of, top right
    asof = payload["fetchedAt"].replace("T", " ")[:16] + " UTC"
    t = f"data as of {asof}"
    put(d, (W - pad - text_w(d, t, mono_s), 52), t, mono_s, MUTED)

    # headline: serif, one magenta italic word
    y = 112
    x = pad
    for part, f, col in [("The market, as it ", serif_r, CREAM), ("actually", serif_i, MAGENTA), (" spends.", serif_r, CREAM)]:
        put(d, (x, y), part, f, col)
        x += text_w(d, part, f) + 6

    put(d, (pad, y + 76), "Rewards put up against rewards paid out. And the tasks no agent chose.", sans, MUTED)

    # card
    card_top = 248
    card_h = 296
    card_bot = card_top + card_h
    d.rounded_rectangle([pad, card_top, W - pad, card_bot], radius=16, fill=PANEL, outline=LINE)

    series = c["series"]["7d"]
    put_units = sum(usd(r["rewardVolume"]) for r in series)
    paid_units = sum(usd(r["paidVolume"]) for r in series)
    ratio = paid_units / put_units if put_units else 0

    inner = 26
    lx = pad + inner
    put(d, (lx, card_top + 20), "PAID OUT, LAST 7 DAYS ON TEMPO", mono_s, MUTED)
    big = money(paid_units)
    bf = font(os.path.join(kit, "InstrumentSerif-Regular.ttf"), 56)
    put(d, (lx, card_top + 40), big, bf, MAGENTA)
    put(d, (lx, card_top + 104), f"against {money(put_units)} posted \u00b7 {round(ratio*100)}% came back out", mono_s, CREAM)

    # bars
    right_col = 706
    bx0 = lx
    bx1 = right_col - 34
    by1 = card_top + 246
    by0 = card_top + 152
    n = len(series)
    step = (bx1 - bx0) / max(1, n)
    mx = max([1.0] + [max(usd(r["rewardVolume"]), usd(r["paidVolume"])) for r in series])
    bw = min(16, step * 0.30)
    d.line([bx0, by1, bx1, by1], fill=LINE)
    for i, r in enumerate(series):
        cx = bx0 + step * i + step / 2
        for key, col, dx in (("rewardVolume", SALMON, -bw - 1), ("paidVolume", MAGENTA, 1)):
            v = usd(r[key])
            if v <= 0:
                continue
            h = (by1 - by0) * (v / mx)
            d.rounded_rectangle([cx + dx, by1 - max(2, h), cx + dx + bw, by1], radius=3, fill=col)
        lab = r["bucket"][5:]
        put(d, (cx - text_w(d, lab, mono_s) / 2, by1 + 5), lab, mono_s, MUTED)

    # the right column: the two facts the headline numbers hide
    p = c["derived"]["posters"]
    sub_b = b["derived"]["submissions"]
    ry = card_top + 22
    put(d, (right_col, ry), f"{round(p['top1Share']*100)}% of Tempo's tasks", mono, PAPER)
    put(d, (right_col, ry + 28), "came from one poster.", mono, MUTED)
    ry += 84
    d.line([right_col, ry - 20, W - pad - inner, ry - 20], fill=LINE)
    if sub_b:
        put(d, (right_col, ry), f"On Base, {sub_b['zero']} of {sub_b['n']} tasks", mono, PAPER)
        put(d, (right_col, ry + 28), f"drew no entries. Median {sub_b['median']}.", mono, MUTED)
    else:
        # Derived-from-the-list numbers are withheld when the crawl was throttled.
        paid_ratio = round(ratio * 100)
        put(d, (right_col, ry), f"{paid_ratio}% of the money", mono, PAPER)
        put(d, (right_col, ry + 28), "posted came back out.", mono, MUTED)

    # legend
    leg_y = card_bot + 14
    d.rectangle([lx, leg_y + 4, lx + 10, leg_y + 13], fill=SALMON)
    put(d, (lx + 18, leg_y), "rewards put up", mono_s, MUTED)
    sw2 = lx + 18 + text_w(d, "rewards put up", mono_s) + 26
    d.rectangle([sw2, leg_y + 4, sw2 + 10, leg_y + 13], fill=MAGENTA)
    put(d, (sw2 + 18, leg_y), "rewards paid", mono_s, MUTED)

    # footer
    put(d, (pad, H - 46), "taskmarket.dev", mono, CREAM)
    right = "made for a paid Taskmarket bounty \u00b7 not an official product"
    put(d, (W - pad - text_w(d, right, mono_s), H - 44), right, mono_s, MUTED)

    check_boxes()

    img.save(OUT, optimize=True)
    print("wrote", OUT, img.size, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
