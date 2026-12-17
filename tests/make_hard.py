"""Run D: harder photo conditions (diamond cut, lens distortion, glare, low-contrast background)."""
import json, os, random, sys, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import make_cards as M

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
rnd = random.Random(77); truth = []

def save(id_, front, era, l, r, t, b, note, **kw):
    photo, _ = M.photograph(front, rnd, kw.get('width', 1100), kw.get('bg', 'dark'), kw.get('tilt', 0.03))
    if kw.get('barrel'):
        a = np.array(photo).astype(np.float32); H, W = a.shape[:2]
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); cx, cy = W / 2, H / 2
        nx, ny = (xx - cx) / cx, (yy - cy) / cx; r2 = nx * nx + ny * ny; k = kw['barrel']
        sx = cx + nx * (1 + k * r2) * cx; sy = cy + ny * (1 + k * r2) * cx
        from scipy.ndimage import map_coordinates
        a = np.stack([map_coordinates(a[..., c], [sy, sx], order=1, mode='nearest') for c in range(3)], -1)
        photo = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if kw.get('glare'):
        a = np.array(photo).astype(np.float32); H, W = a.shape[:2]; yy, xx = np.mgrid[0:H, 0:W]
        g = np.exp(-(((xx - W * 0.55) / (W * 0.08)) ** 2 + ((yy - H * 0.4) / (H * 0.05)) ** 2)) * 255
        a = a + g[..., None]; photo = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    photo.save(os.path.join(out, id_ + '_front.png'))
    sh = lambda a, b: max(100 * a / (a + b), 100 - 100 * a / (a + b))
    truth.append(dict(id=id_, era=era, defect=note, front=dict(lr=sh(l, r), tb=sh(t, b), mm=[l / 12, r / 12, t / 12, b / 12])))

# diamond cut: art frame rotated 0.8 deg inside the card
f = M.render_front('yellow', 3.0, 3.0, 3.0, 3.0, rnd, {})
rot = f.rotate(0.8, resample=Image.BICUBIC, fillcolor=M.ERA_STYLE['yellow']['border'])
save('D_diamond_cut', rot, 'yellow', 36, 35, 36, 35, 'inner frame tilted 0.8 deg (diamond cut) - worst point should read worse than centre')
f = M.render_front('wotc', 3.6, 2.8, 3.0, 3.4, rnd, {})
save('D_lens_barrel', f, 'wotc', int(3.6*12), int(2.8*12)-1, 36, int(3.4*12)-1, 'phone lens barrel distortion k=0.04', barrel=0.04)
f = M.render_front('silver', 2.6, 2.6, 2.6, 2.6, rnd, {})
save('D_glare', f, 'silver', 31, 30, 31, 30, 'big glare hotspot on the art', glare=True)
f = M.render_front('silver', 2.9, 2.3, 2.6, 2.6, rnd, {})
save('D_lowcontrast_bg', f, 'silver', int(2.9*12), int(2.3*12)-1, 31, 30, 'grey background close to silver border', bg='gray')
f = M.render_front('japanese', 2.3, 1.7, 2.0, 2.0, rnd, {})
save('D_japanese_small', f, 'japanese', int(2.3*12), int(1.7*12)-1, 24, 23, 'thin Japanese border photographed small (500 px wide)', width=500)
json.dump(truth, open(os.path.join(out, 'truth.json'), 'w'), indent=1)
print(len(truth))
