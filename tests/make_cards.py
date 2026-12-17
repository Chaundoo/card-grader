"""Synthetic test-card generator for Chaundoo Card Grader.

Makes phone-style photos of Pokémon-shaped cards (63 x 88 mm, 3.17 mm corner radius) with
KNOWN border widths and KNOWN defects, across eras (WotC yellow, EX–SM yellow with bottom text,
SWSH/SV silver, Japanese thin border, full art, e-Card strip) plus blue backs.
Each photo gets a random background, small rotation, perspective tilt, lighting gradient, blur,
sensor noise and JPEG compression, so the grader is tested on messy input, not clean renders.

Usage: python3 make_cards.py OUTDIR   ->  writes PNGs + truth.json
"""
import json, math, os, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PX = 12  # px per mm in the flat render
CW, CH = 63 * PX, 88 * PX
R_CORNER = 3.17


def rounded_mask(w, h, r):
    m = Image.new('L', (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    return m


def noise_art(w, h, rnd, base):
    """Busy 'artwork': smooth colour blobs + strokes."""
    a = np.zeros((h, w, 3), np.float32)
    a[:] = base
    yy, xx = np.mgrid[0:h, 0:w]
    for _ in range(14):
        cx, cy, s = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(w * 0.08, w * 0.4)
        col = np.array([rnd.uniform(30, 230) for _ in range(3)], np.float32)
        g = np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * s * s))[..., None]
        a = a * (1 - 0.7 * g) + col * 0.7 * g
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    for _ in range(25):  # art outlines (these must NOT be read as scratches)
        x0, y0 = rnd.uniform(0, w), rnd.uniform(0, h)
        pts = [(x0 + rnd.uniform(-60, 60), y0 + rnd.uniform(-60, 60)) for _ in range(4)]
        d.line([(x0, y0)] + pts, fill=tuple(int(rnd.uniform(0, 80)) for _ in range(3)), width=rnd.choice([2, 3]))
    return img


ERA_STYLE = {
    'wotc': dict(border=(240, 205, 45), nominal=3.2, frame=(205, 95, 60), text_bottom=False),
    'yellow': dict(border=(245, 214, 60), nominal=2.9, frame=(90, 150, 210), text_bottom=True),
    'silver': dict(border=(196, 198, 202), nominal=2.6, frame=(230, 180, 70), text_bottom=True),
    'japanese': dict(border=(238, 206, 52), nominal=2.0, frame=(120, 190, 120), text_bottom=True),
    'ecard': dict(border=(236, 212, 70), nominal=3.0, frame=(170, 120, 200), text_bottom=False, strip=True),
    'fullart': dict(border=None, nominal=1.6, frame=None, text_bottom=False),
}


def render_front(era, L, Rr, T, B, rnd, defects):
    st = ERA_STYLE[era]
    img = Image.new('RGB', (CW, CH), st['border'] or (0, 0, 0))
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = int(L * PX), int(T * PX), CW - int(Rr * PX), CH - int(B * PX)
    if era == 'fullart':
        art = noise_art(CW, CH, rnd, (90, 70, 140))
        img.paste(art, (0, 0))
        d = ImageDraw.Draw(img)
        d.rectangle([x0, y0, x1, y1], outline=(235, 215, 120), width=5)  # thin frame line
    else:
        d.rectangle([x0, y0, x1, y1], fill=st['frame'])
        ax0, ay0, ax1, ay1 = x0 + 4 * PX, y0 + 9 * PX, x1 - 4 * PX, y0 + 44 * PX
        img.paste(noise_art(ax1 - ax0, ay1 - ay0, rnd, (150, 150, 150)), (ax0, ay0))
        d.rectangle([ax0, ay0, ax1, ay1], outline=(170, 170, 170), width=6)
        for k in range(6):  # attack text
            ty = ay1 + 6 * PX + k * 4 * PX
            d.rectangle([x0 + 5 * PX, ty, x0 + 5 * PX + rnd.randint(20, 40) * PX, ty + PX * 1.6], fill=(30, 30, 30))
        d.rectangle([x0 + 3 * PX, y0 + 2 * PX, x0 + 30 * PX, y0 + 6 * PX], fill=(25, 25, 25))  # name
        if st['text_bottom']:  # illustrator / copyright text inside the bottom border
            ty = CH - int(B * PX) + int(B * PX * 0.25)
            for k in range(9):
                tx = int(3 * PX + k * 3.2 * PX)
                d.rectangle([tx, ty, tx + int(2.2 * PX), ty + int(B * PX * 0.4)], fill=(40, 40, 40))
        if st.get('strip'):  # e-Reader dot strip just inside the left border
            for yy in range(y0 + 10 * PX, y1 - 10 * PX, 6):
                d.rectangle([x0, yy, x0 + 2 * PX, yy + 3], fill=(20, 20, 20))
    apply_defects(img, defects, rnd, front=True, border=(L, Rr, T, B))
    return img


def render_back(L, Rr, T, B, rnd, defects):
    img = Image.new('RGB', (CW, CH), (32, 62, 150))
    a = np.array(img).astype(np.float32)
    yy, xx = np.mgrid[0:CH, 0:CW]
    x0, y0, x1, y1 = int(L * PX), int(T * PX), CW - int(Rr * PX), CH - int(B * PX)
    inner = (xx >= x0) & (xx < x1) & (yy >= y0) & (yy < y1)
    swirl = 0.5 + 0.5 * np.sin((xx - CW / 2) * 0.012 + np.sin(yy * 0.008) * 3)
    col = np.stack([60 + 50 * swirl, 110 + 60 * swirl, 200 + 40 * swirl], -1)
    a[inner] = col[inner]
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    d.ellipse([CW / 2 - 14 * PX, CH / 2 - 14 * PX, CW / 2 + 14 * PX, CH / 2 + 14 * PX], fill=(220, 40, 40))
    d.chord([CW / 2 - 14 * PX, CH / 2 - 14 * PX, CW / 2 + 14 * PX, CH / 2 + 14 * PX], 0, 180, fill=(240, 240, 240))
    apply_defects(img, defects, rnd, front=False, border=(L, Rr, T, B))
    return img


def apply_defects(img, defects, rnd, front, border):
    d = ImageDraw.Draw(img)
    side_key = 'front' if front else 'back'
    for df in defects.get(side_key, []):
        k = df['type']
        if k == 'edge_whitening':  # fraction of each listed edge gets chipped white specks
            for side in df['sides']:
                L = CH if side in ('left', 'right') else CW
                n = int(df['frac'] * L / 6)
                for _ in range(n):
                    a = rnd.uniform(0.1, 0.9) * L
                    depth = rnd.uniform(0.25, 0.6) * PX
                    ln = rnd.uniform(3, 9)
                    box = {'left': [0, a, depth, a + ln], 'right': [CW - depth, a, CW, a + ln],
                           'top': [a, 0, a + ln, depth], 'bottom': [a, CH - depth, a + ln, CH]}[side]
                    d.rectangle(box, fill=(245, 245, 240))
        elif k == 'corner_whitening':
            for c in df['corners']:
                cx, cy = {'tl': (0, 0), 'tr': (CW, 0), 'br': (CW, CH), 'bl': (0, CH)}[c]
                r = R_CORNER * PX
                for _ in range(int(df['amount'] * 40)):
                    ang = rnd.uniform(0, math.pi / 2)
                    ox = (r - r * math.cos(ang)) + rnd.uniform(0, 0.5) * PX
                    oy = (r - r * math.sin(ang)) + rnd.uniform(0, 0.5) * PX
                    px = cx + (ox if cx == 0 else -ox); py = cy + (oy if cy == 0 else -oy)
                    d.ellipse([px - 2, py - 2, px + 2, py + 2], fill=(246, 246, 242))
        elif k == 'corner_ding':
            for c in df['corners']:
                s = df['mm'] * PX
                cx, cy = {'tl': (0, 0), 'tr': (CW, 0), 'br': (CW, CH), 'bl': (0, CH)}[c]
                sx = 1 if cx == 0 else -1; sy = 1 if cy == 0 else -1
                off = R_CORNER * PX * 0.29
                tri = [(cx + sx * (off + s * 1.3), cy + sy * off), (cx + sx * off, cy + sy * (off + s * 1.3)), (cx + sx * (off - 6), cy + sy * (off - 6))]
                d.polygon(tri, fill=(1, 2, 3))  # marked as 'hole' -> made transparent later
        elif k == 'scratch':
            x0, y0 = df['x'] * CW, df['y'] * CH
            ang = df['angle']; ln = df['mm'] * PX
            d.line([x0, y0, x0 + math.cos(ang) * ln, y0 + math.sin(ang) * ln], fill=(250, 250, 250), width=2)
        elif k == 'crease':
            x0, y0, x1, y1 = df['line']
            P = [(x0 * CW, y0 * CH), (x1 * CW, y1 * CH)]
            d.line(P, fill=(255, 255, 255), width=3)
            d.line([(p[0] + 3, p[1] + 3) for p in P], fill=(20, 20, 20), width=2)
        elif k == 'spots':
            L, Rr, T, B = border
            for _ in range(df['n']):
                side = rnd.choice(['left', 'right', 'top'])
                if side == 'left': x, y = rnd.uniform(1, L - 0.8) * PX, rnd.uniform(15, 70) * PX
                elif side == 'right': x, y = CW - rnd.uniform(1, Rr - 0.8) * PX, rnd.uniform(15, 70) * PX
                else: x, y = rnd.uniform(12, 50) * PX, rnd.uniform(1, T - 0.8) * PX
                r = rnd.uniform(1.8, 3)
                d.ellipse([x - r, y - r, x + r, y + r], fill=(60, 50, 40))


BGS = {
    'dark': lambda w, h, rnd: np.full((h, w, 3), rnd.uniform(20, 45), np.float32),
    'wood': None, 'gray': lambda w, h, rnd: np.full((h, w, 3), rnd.uniform(70, 95), np.float32),
    'black_mat': lambda w, h, rnd: np.full((h, w, 3), 12, np.float32),
}


def photograph(card, rnd, width_px, bg='dark', tilt=0.03, rot=2.5):
    """Places the flat card into a phone-like photo. Returns (photo, corner points)."""
    rgba = card.convert('RGBA')
    mask = rounded_mask(CW, CH, R_CORNER * PX)
    arr = np.array(rgba); hole = (arr[..., 0] == 1) & (arr[..., 1] == 2) & (arr[..., 2] == 3)
    m = np.array(mask); m[hole] = 0
    rgba.putalpha(Image.fromarray(m))
    s = width_px / CW
    Wp, Hp = int(width_px * 1.45), int(width_px * 1.45 / CW * CH * 1.0 + width_px * 0.35)
    if bg == 'wood':
        yy, xx = np.mgrid[0:Hp, 0:Wp]
        v = 80 + 25 * np.sin(xx * 0.05 + np.sin(yy * 0.01) * 4)
        base = np.stack([v * 1.3, v * 0.9, v * 0.6], -1)
    else:
        base = BGS[bg](Wp, Hp, rnd)
    yy, xx = np.mgrid[0:Hp, 0:Wp]
    cx, cy = Wp / 2 + rnd.uniform(-0.05, 0.05) * Wp, Hp / 2 + rnd.uniform(-0.05, 0.05) * Hp
    ang = math.radians(rnd.uniform(-rot, rot))
    # destination corners with rotation + perspective tilt
    hw, hh = CW * s / 2, CH * s / 2
    src = [(0, 0), (CW, 0), (CW, CH), (0, CH)]
    dst = []
    for i, (ux, uy) in enumerate([(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]):
        k = 1 + (rnd.uniform(-tilt, tilt))
        ux, uy = ux * k, uy * k
        dst.append((cx + ux * math.cos(ang) - uy * math.sin(ang), cy + ux * math.sin(ang) + uy * math.cos(ang)))
    coeffs = find_coeffs(dst, src)
    warped = rgba.transform((Wp, Hp), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    photo = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).convert('RGBA')
    # soft shadow
    sh = Image.new('RGBA', (Wp, Hp), (0, 0, 0, 0)); sh.putalpha(warped.split()[3].filter(ImageFilter.GaussianBlur(6)).point(lambda v: v * 0.35))
    photo.alpha_composite(sh, (4, 5)) if False else None
    photo.alpha_composite(warped)
    a = np.array(photo.convert('RGB')).astype(np.float32)
    grad = 1 + 0.12 * ((xx / Wp) - 0.5) + 0.08 * ((yy / Hp) - 0.5)  # uneven light
    a *= grad[..., None]
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(rnd.uniform(0.5, 0.9)))
    a = np.array(out).astype(np.float32) + np.random.default_rng(rnd.randint(0, 99999)).normal(0, 2.5, (Hp, Wp, 3))
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    import io
    buf = io.BytesIO(); out.save(buf, 'JPEG', quality=88); buf.seek(0)
    return Image.open(buf).convert('RGB'), dst


def find_coeffs(pa, pb):
    A = []
    for p1, p2 in zip(pa, pb):
        A.append([p1[0], p1[1], 1, 0, 0, 0, -p2[0] * p1[0], -p2[0] * p1[1]])
        A.append([0, 0, 0, p1[0], p1[1], 1, -p2[1] * p1[0], -p2[1] * p1[1]])
    A = np.array(A, float); B = np.array(pb, float).reshape(8)
    return np.linalg.solve(A, B).tolist()


def share(a, b):
    s = 100 * a / (a + b)
    return max(s, 100 - s)


def main(out):
    os.makedirs(out, exist_ok=True)
    rnd = random.Random(2026)
    cases = []
    # --- Run A: centering sweep across eras (clean cards) ---
    offs = [0.0, 0.25, 0.5, 0.8, 1.1]
    for era in ['wotc', 'yellow', 'silver', 'japanese', 'ecard', 'fullart']:
        for i, o in enumerate(offs):
            nom = ERA_STYLE[era]['nominal']
            olr = o * nom / 3 * rnd.choice([-1, 1]); otb = rnd.uniform(-0.5, 0.5) * o * nom / 3
            cases.append(dict(id=f'A_{era}_{i}', era=era, L=nom + olr, R=nom - olr, T=nom + otb, B=nom - otb + (0.2 if era == 'yellow' else 0), defects={}, back=False))
    # --- Run B: defects (front + back, yellow & silver eras) ---
    D = [
        ('clean', {}),
        ('back_whitening_light', {'back': [{'type': 'edge_whitening', 'sides': ['top', 'right'], 'frac': 0.04}]}),
        ('back_whitening_heavy', {'back': [{'type': 'edge_whitening', 'sides': ['top', 'right', 'bottom', 'left'], 'frac': 0.3}]}),
        ('corner_whitening', {'back': [{'type': 'corner_whitening', 'corners': ['tl', 'br'], 'amount': 1.0}]}),
        ('corner_ding', {'front': [{'type': 'corner_ding', 'corners': ['tr'], 'mm': 1.2}]}),
        ('print_spots', {'front': [{'type': 'spots', 'n': 4}]}),
        ('scratch_border', {'front': [{'type': 'scratch', 'x': 0.02, 'y': 0.3, 'angle': 1.45, 'mm': 9}]}),
        ('crease', {'front': [{'type': 'crease', 'line': [0.0, 0.62, 1.0, 0.48]}]}),
    ]
    for era in ['yellow', 'silver', 'wotc']:
        for name, df in D:
            nom = ERA_STYLE[era]['nominal']; olr = rnd.uniform(-0.25, 0.25)
            cases.append(dict(id=f'B_{era}_{name}', era=era, L=nom + olr, R=nom - olr, T=nom, B=nom, defects=df, back=True, bL=2.1 + 0.3, bR=2.1 - 0.3, bT=2.0, bB=2.0, defect=name))
    # --- Run C: photo conditions on one card ---
    for k, (bg, w, tilt) in enumerate([('wood', 1100, 0.03), ('gray', 1100, 0.03), ('black_mat', 700, 0.02), ('dark', 1600, 0.06), ('dark', 520, 0.02)]):
        cases.append(dict(id=f'C_photo_{k}_{bg}_{w}', era='yellow', L=3.3, R=2.5, T=2.9, B=3.1, defects={}, back=False, bg=bg, width=w, tilt=tilt))

    truth = []
    for c in cases:
        f = render_front(c['era'], c['L'], c['R'], c['T'], c['B'], rnd, c['defects'])
        photo, corners = photograph(f, rnd, c.get('width', rnd.choice([950, 1100, 1250])), c.get('bg', rnd.choice(['dark', 'dark', 'black_mat', 'wood'])), c.get('tilt', 0.03))
        photo.save(os.path.join(out, c['id'] + '_front.png'))
        # truth from the pixels actually drawn (rectangle() includes its end pixel, hence the -1)
        l, r, tt, b = int(c['L'] * PX), int(c['R'] * PX) - 1, int(c['T'] * PX), int(c['B'] * PX) - 1
        t = dict(id=c['id'], era=c['era'], defect=c.get('defect', 'clean'), front=dict(lr=share(l, r), tb=share(tt, b), mm=[l / PX, r / PX, tt / PX, b / PX]))
        if c['back']:
            b = render_back(c['bL'], c['bR'], c['bT'], c['bB'], rnd, c['defects'])
            photo, _ = photograph(b, rnd, rnd.choice([950, 1100, 1250]), rnd.choice(['dark', 'black_mat', 'wood']))
            photo.save(os.path.join(out, c['id'] + '_back.png'))
            t['back'] = dict(lr=share(int(c['bL'] * PX), int(c['bR'] * PX)), tb=share(int(c['bT'] * PX), int(c['bB'] * PX)))
        truth.append(t)
    json.dump(truth, open(os.path.join(out, 'truth.json'), 'w'), indent=1)
    print(len(truth), 'cases')


if __name__ == '__main__':
    main(sys.argv[1])
