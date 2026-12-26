#!/usr/bin/env python3
"""Generate crisp 1200x630 Open Graph / Twitter share cards for each public report in data/research.json."""
from __future__ import annotations

import json
import textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
RESEARCH_PATH = ROOT_DIR / "data" / "research.json"
ASSETS_DIR = ROOT_DIR / "assets"

W, H = 1200, 630
BG = (15, 23, 42)          # #0f172a
TOP_BAR = (37, 99, 235)    # #2563eb
CARD_BG = (30, 41, 59)     # #1e293b
CARD_BORDER = (51, 65, 85) # #334155
WHITE = (248, 250, 252)    # #f8fafc
SLATE_200 = (203, 213, 225)# #cbd5e1
SLATE_400 = (148, 163, 184)# #94a3b8
SKY_300 = (125, 211, 252)  # #7dd3fc
BLUE_400 = (96, 165, 250)  # #60a5fa
DIVIDER = (51, 65, 85)     # #334155


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for p in candidates:
        fp = Path(p)
        if fp.exists():
            return ImageFont.truetype(str(fp), size=size)
    return ImageFont.load_default()


FONT_BOLD = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_SEMI = [
    r"C:\Windows\Fonts\seguisb.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_REG = [
    r"C:\Windows\Fonts\segoeui.ttf",
    r"C:\Windows\Fonts\arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_w: int, max_lines: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur: list[str] = []
    for w in words:
        trial = " ".join(cur + [w])
        bbox = draw.textbbox((0, 0), trial, font=font)
        if bbox[2] - bbox[0] <= max_w or not cur:
            cur.append(w)
        else:
            lines.append(" ".join(cur))
            cur = [w]
            if len(lines) >= max_lines:
                break
    if cur and len(lines) < max_lines:
        lines.append(" ".join(cur))
    if len(lines) == max_lines and len(" ".join(lines).split()) < len(words):
        last = lines[-1].rstrip(".,;:")
        lines[-1] = last + "..."
    return lines


def render_report_card(report: dict, out_path: Path) -> None:
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)

    # Top cobalt accent stripe
    draw.rectangle([0, 0, W, 12], fill=TOP_BAR)

    # RW brand square (matching assets/og.png)
    bx, by, bs = 72, 58, 72
    draw.rounded_rectangle([bx, by, bx + bs, by + bs], radius=14, fill=WHITE)
    f_rw = load_font(FONT_BOLD, 34)
    rw_box = draw.textbbox((0, 0), "RW", font=f_rw)
    rw_w = rw_box[2] - rw_box[0]
    rw_h = rw_box[3] - rw_box[1]
    draw.text((bx + (bs - rw_w) / 2 - rw_box[0], by + (bs - rw_h) / 2 - rw_box[1]), "RW", fill=BG, font=f_rw)

    # Kicker & Category
    f_kicker = load_font(FONT_BOLD, 20)
    f_subkicker = load_font(FONT_REG, 19)
    kicker = f"COMPUTE & POWER REGWATCH  ·  {report.get('number', 'RESEARCH').upper()}"
    draw.text((168, 65), kicker, fill=SKY_300, font=f_kicker)
    cat_line = f"{report.get('category', 'Research Report')}  ·  Published {report.get('publishedDate', '')}"
    draw.text((168, 97), cat_line, fill=SLATE_400, font=f_subkicker)

    # Title (up to 2 lines)
    title_str = report["title"]
    t_size = 48 if len(title_str) <= 44 else (42 if len(title_str) <= 82 else 36)
    f_title = load_font(FONT_BOLD, t_size)
    title_lines = wrap_text(draw, title_str, f_title, W - 144, 2)
    y = 166
    for ln in title_lines:
        draw.text((72, y), ln, fill=WHITE, font=f_title)
        y += 58 if t_size == 48 else (52 if t_size == 42 else 46)

    # Subtitle (up to 2 lines)
    y += 10
    f_deck = load_font(FONT_REG, 24)
    deck_lines = wrap_text(draw, report.get("subtitle", ""), f_deck, W - 144, 2)
    for ln in deck_lines:
        draw.text((72, y), ln, fill=SLATE_200, font=f_deck)
        y += 34

    # 3 crisp KPI pills
    metrics = (report.get("keyMetrics") or [])[:3]
    pill_y = 376
    pill_h = 104
    gap = 20
    pill_w = (W - 144 - gap * (len(metrics) - 1)) // max(1, len(metrics))
    f_kpi_lbl = load_font(FONT_SEMI, 15)
    f_kpi_val = load_font(FONT_BOLD, 30)
    f_kpi_note = load_font(FONT_REG, 13)

    for idx, m in enumerate(metrics):
        px = 72 + idx * (pill_w + gap)
        draw.rounded_rectangle([px, pill_y, px + pill_w, pill_y + pill_h], radius=12, fill=CARD_BG, outline=CARD_BORDER, width=1)
        lbl = str(m.get("label", "")).upper()
        val = str(m.get("value", ""))
        note = str(m.get("note", ""))
        draw.text((px + 18, pill_y + 14), lbl[:34], fill=SKY_300, font=f_kpi_lbl)
        draw.text((px + 18, pill_y + 38), val, fill=WHITE, font=f_kpi_val)
        note_lines = wrap_text(draw, note, f_kpi_note, pill_w - 36, 1)
        if note_lines:
            draw.text((px + 18, pill_y + 78), note_lines[0], fill=SLATE_400, font=f_kpi_note)

    # Divider & Footer (matching assets/og.png)
    draw.line([72, 514, W - 72, 514], fill=DIVIDER, width=1)
    f_author = load_font(FONT_BOLD, 24)
    f_url = load_font(FONT_REG, 20)
    draw.text((72, 534), "By Dave Friedman  ·  Buy the Rumor; Sell the News", fill=WHITE, font=f_author)
    url_short = "dfriedman.github.io/compute-power-regwatch/" + report.get("reportPath", "")
    draw.text((72, 572), url_short, fill=BLUE_400, font=f_url)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


def main() -> int:
    doc = json.loads(RESEARCH_PATH.read_text(encoding="utf-8"))
    for idx, rep in enumerate(doc.get("reports") or [], start=1):
        if rep.get("visibility") != "public":
            continue
        out_name = rep.get("ogImage") or f"og-report-{idx:02d}.png"
        out_path = ASSETS_DIR / out_name
        render_report_card(rep, out_path)
        print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
