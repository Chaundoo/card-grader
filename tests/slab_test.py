import json, random, numpy as np
from PIL import Image, ImageDraw, ImageFilter
import make_cards as M
rnd = random.Random(5)
f = M.render_front('yellow', 3.4, 2.5, 2.9, 2.9, rnd, {}).convert('RGBA')
mask = M.rounded_mask(M.CW, M.CH, M.R_CORNER * 12); f.putalpha(mask)
PX = 12; SW, SH = int(84 * PX), int(136 * PX)  # slab ~ 84 x 136 mm
slab = Image.new('RGBA', (SW, SH), (200, 205, 210, 70))
d = ImageDraw.Draw(slab)
d.rectangle([0, 0, SW - 1, SH - 1], outline=(235, 238, 240, 255), width=10)
d.rectangle([40, 30, SW - 40, 30 + 26 * PX], fill=(250, 250, 250, 255), outline=(200, 30, 30, 255), width=8)
d.rectangle([70, 80, SW - 300, 120], fill=(20, 20, 20, 255)); d.rectangle([SW - 250, 70, SW - 80, 200], fill=(20, 20, 20, 255))
cx, cy = (SW - M.CW) // 2, 30 + 26 * PX + 60
slab.alpha_composite(f, (cx, cy))
bg = Image.new('RGBA', (SW + 300, SH + 300), (25, 25, 28, 255)); bg.alpha_composite(slab, (150, 150))
img = bg.convert('RGB').filter(ImageFilter.GaussianBlur(0.7))
img.save('cards_hard/D_slab_front.png')
corners = [[150 + cx, 150 + cy], [150 + cx + M.CW, 150 + cy], [150 + cx + M.CW, 150 + cy + M.CH], [150 + cx, 150 + cy + M.CH]]
l, r, t, b = int(3.4 * 12), int(2.5 * 12) - 1, int(2.9 * 12), int(2.9 * 12) - 1
sh = lambda a, b: max(100 * a / (a + b), 100 - 100 * a / (a + b))
json.dump(dict(corners=corners, lr=sh(l, r), tb=sh(t, b)), open('cards_hard/D_slab_truth.json', 'w'))
