# Фон окна установщика (.dmg). Пишет HTML-страницу, render-dmg-background.sh снимает её
# в dmg-background.png и dmg-background@2x.png:
#
#   bash packaging/macos/render-dmg-background.sh
#
# Цвета и шрифт — из окна программы (assets/ui/index.html, тёмная тема).
# Размеры и центры значков должны совпадать с dmg-settings.py.
import os

FONTS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "assets", "ui", "fonts"))

# Окно показывает W x H, картинка больше: Finder рисует её от левого верхнего угла,
# а всё за её краем заливает белым — растянутое окно должно оставаться тёмным.
W, H = 660, 400
IMG_W, IMG_H = 1600, 1000

ICON = 108                      # icon_size в dmg-settings.py
APP_X, APPS_X = 170, 490        # центры значков
ICON_Y = 214
MID_X = (APP_X + APPS_X) // 2

# Подпись под значком Finder рисует сам, и на картинке — всегда чёрным, даже в тёмной теме.
# Поэтому под подписями светлые плашки, как кнопки в окне программы: чёрный текст на них читается.
# Центр подписи при text_size 12 — на 16.5 pt ниже значка.
LABEL_Y = ICON_Y + ICON / 2 + 16.5
LABEL_H = 22
LABELS = ((APP_X, 108), (APPS_X, 96))  # «F_ckCensor.app» (расширения бывают видны) и «Applications»

BG, TEXT, MUTED, FAINT = "#121212", "#f2f2f2", "#9a9a9a", "#7a7a7a"

arrow = (f'<path d="M{MID_X - 28} {ICON_Y} H{MID_X + 28} M{MID_X + 18} {ICON_Y - 10} L{MID_X + 28} {ICON_Y} '
         f'L{MID_X + 18} {ICON_Y + 10}" fill="none" stroke="{MUTED}" stroke-width="2" '
         f'stroke-linecap="round" stroke-linejoin="round"/>')

labels = "".join(
    f'<rect x="{cx - w / 2}" y="{LABEL_Y - LABEL_H / 2}" width="{w}" height="{LABEL_H}" rx="8" fill="{TEXT}"/>'
    for cx, w in LABELS)

html = f'''<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="file://{FONTS}/fonts.css">
<style>
html,body {{ margin:0; width:{IMG_W}px; height:{IMG_H}px; overflow:hidden; background:{BG}; }}
.stage {{ position:relative; width:{IMG_W}px; height:{IMG_H}px; font-family:'IBM Plex Mono', monospace; }}
svg {{ position:absolute; inset:0; }}
.title {{ position:absolute; left:0; width:{W}px; top:52px; text-align:center; color:{TEXT};
  font-weight:700; font-size:36px; line-height:44px; }}
.sub {{ position:absolute; left:0; width:{W}px; top:104px; text-align:center; color:{MUTED}; font-size:13px; }}
.hint {{ position:absolute; left:0; width:{W}px; top:{H - 38}px; text-align:center; color:{FAINT}; font-size:11px; }}
</style></head><body><div class="stage">
<svg width="{IMG_W}" height="{IMG_H}" viewBox="0 0 {IMG_W} {IMG_H}">{arrow}{labels}</svg>
<div class="title">F_ckCensor</div>
<div class="sub">перетащите в программы</div>
<div class="hint">не открывается? настройки → конфиденциальность → «всё равно открыть»</div>
</div></body></html>'''
print(html)
