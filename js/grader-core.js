/* Chaundoo Card Grader – image analysis core.
 * Pure JavaScript, no libraries, so it runs on GitHub Pages, offline, in a phone browser,
 * and in Node for the test harness. Every function works on an "image" object:
 *   { width, height, data }  where data is RGBA bytes (like canvas ImageData).
 *
 * Pipeline (front and back are analysed the same way):
 *   1. findCard      – separate card from background, fit 4 straight edge lines (rounded corners ignored)
 *   2. warp          – perspective-correct the card to a flat 750 × 1048 px rectangle (1 px ≈ 0.084 mm)
 *   3. measureBorders– 49 inward "walks" per side, RANSAC line fit (handles tilted print + border text)
 *   4. inspectEdges / inspectCorners – whitening + missing corner material, in mm / mm²
 *   5. inspectSurface– print spots, scratches and creases in the uniform border, glare + blur checks
 *   6. gradeReport   – PSA / BGS / CGC projections with reasons
 */
(function (root) {
  const S = (typeof module !== 'undefined' && module.exports) ? require('./standards.js') : root.CGStandards;

  const CONFIG = {
    warpW: 750,
    cornerRadiusMM: 3.0,
    // Defect → subgrade tables (tuned on the synthetic test set; recalibrate with real slabs).
    cornerSteps: [[0.06, 10], [0.15, 9.5], [0.3, 9], [0.5, 8.5], [0.75, 8], [1.1, 7], [1.6, 6], [2.4, 5], [3.6, 4], [Infinity, 3]],
    edgeSteps: [[0.006, 10], [0.018, 9.5], [0.04, 9], [0.07, 8.5], [0.11, 8], [0.17, 7], [0.26, 6], [0.4, 5], [Infinity, 4]],
    spotSteps: [[0, 10], [1, 9.5], [3, 9], [6, 8.5], [Infinity, 8]],
    scratchSteps: [[0, 10], [1, 8.5], [2, 8], [Infinity, 7]],
    creaseGrade: 5,
    heavyCreaseGrade: 4,
    phoneTolerance: 1.0, // centering points we forgive for phone/measurement error
    bias: { PSA: 0, BGS: 0, CGC: 0 }, // set by the calibration log
  };

  /* ---------- small helpers ---------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist3 = (r1, g1, b1, r2, g2, b2) => Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
  const median = (arr) => {
    if (!arr.length) return NaN;
    const a = Float64Array.from(arr).sort();
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const pct = (arr, p) => {
    if (!arr.length) return NaN;
    const a = Float64Array.from(arr).sort();
    return a[clamp(Math.round((a.length - 1) * p), 0, a.length - 1)];
  };
  function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function makeImage(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }

  function sample(img, x, y, out) { // bilinear, clamps at the border
    const w = img.width, h = img.height, d = img.data;
    x = clamp(x, 0, w - 1.001); y = clamp(y, 0, h - 1.001);
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
    const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) {
      out[c] = (d[i00 + c] * (1 - fx) + d[i10 + c] * fx) * (1 - fy) + (d[i01 + c] * (1 - fx) + d[i11 + c] * fx) * fy;
    }
    return out;
  }

  function downscale(img, maxSide) {
    const s = Math.max(img.width, img.height) / maxSide;
    if (s <= 1) return { img, scale: 1 };
    const w = Math.round(img.width / s), h = Math.round(img.height / s);
    const out = makeImage(w, h), o = out.data, d = img.data;
    const k = Math.ceil(s);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, n = 0;
      const sx = Math.floor(x * s), sy = Math.floor(y * s);
      for (let yy = sy; yy < Math.min(sy + k, img.height); yy++) for (let xx = sx; xx < Math.min(sx + k, img.width); xx++) {
        const i = (yy * img.width + xx) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
      }
      const j = (y * w + x) * 4; o[j] = r / n; o[j + 1] = g / n; o[j + 2] = b / n; o[j + 3] = 255;
    }
    return { img: out, scale: s };
  }

  /* ---------- 1. find the card ---------- */
  function backgroundModel(img) {
    const w = img.width, h = img.height, d = img.data, m = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const R = [], G = [], B = [];
    const push = (x, y) => { const i = (y * w + x) * 4; R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); };
    for (let y = 0; y < h; y += 2) for (let x = 0; x < m; x += 2) { push(x, y); push(w - 1 - x, y); }
    for (let x = 0; x < w; x += 2) for (let y = 0; y < m; y += 2) { push(x, y); push(x, h - 1 - y); }
    const bg = [median(R), median(G), median(B)];
    const ds = R.map((_, i) => dist3(R[i], G[i], B[i], bg[0], bg[1], bg[2]));
    const spread = pct(ds, 0.9);
    return { color: bg, spread, thr: Math.max(30, spread * 1.6 + 12) };
  }

  function lineFit(pts) { // fits u = a*v + b, pts = [[v,u],...], with two rounds of outlier trimming
    let P = pts.slice();
    let a = 0, b = 0;
    for (let round = 0; round < 3; round++) {
      let sv = 0, su = 0, svv = 0, svu = 0; const n = P.length;
      if (n < 2) break;
      for (const [v, u] of P) { sv += v; su += u; svv += v * v; svu += v * u; }
      const den = n * svv - sv * sv;
      a = den ? (n * svu - sv * su) / den : 0; b = (su - a * sv) / n;
      const res = P.map(([v, u]) => Math.abs(u - (a * v + b)));
      const lim = Math.max(1.0, pct(res, 0.8) * 2);
      P = P.filter((p, i) => res[i] <= lim);
    }
    return { a, b, n: P.length };
  }

  function intersect(vert, horz) { // vert: x = a*y + b ; horz: y = c*x + d
    const y = (horz.a * vert.b + horz.b) / (1 - horz.a * vert.a);
    return [vert.a * y + vert.b, y];
  }

  function findCard(full) {
    const { img, scale } = downscale(full, 640);
    const w = img.width, h = img.height, d = img.data;
    const bgm = backgroundModel(img);
    const [br, bgc, bb] = bgm.color;
    let mask = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) mask[i] = dist3(d[p], d[p + 1], d[p + 2], br, bgc, bb) > bgm.thr ? 1 : 0;
    mask = morph(mask, w, h, 2, true); mask = morph(mask, w, h, 2, false); // close small gaps
    const comp = largestComponent(mask, w, h);
    if (!comp || comp.area < w * h * 0.08) return { ok: false, reason: 'Could not separate the card from the background. Use a plain, darker background or drag the corners by hand.', bg: bgm };
    const lab = comp.labels, id = comp.id;
    // rough corners from extreme diagonals
    let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], brc = [0, 0, -Infinity], bl = [0, 0, Infinity];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (lab[y * w + x] !== id) continue;
      if (x + y < tl[2]) tl = [x, y, x + y];
      if (x + y > brc[2]) brc = [x, y, x + y];
      if (x - y > tr[2]) tr = [x, y, x - y];
      if (x - y < bl[2]) bl = [x, y, x - y];
    }
    const rowL = [], rowR = [], colT = [], colB = [];
    const y0 = Math.min(tl[1], tr[1]), y1 = Math.max(bl[1], brc[1]);
    for (let y = y0; y <= y1; y++) {
      let xl = -1, xr = -1;
      for (let x = 0; x < w; x++) if (lab[y * w + x] === id) { xl = x; break; }
      for (let x = w - 1; x >= 0; x--) if (lab[y * w + x] === id) { xr = x; break; }
      if (xl >= 0) { rowL.push([y, xl]); rowR.push([y, xr]); }
    }
    const x0 = Math.min(tl[0], bl[0]), x1 = Math.max(tr[0], brc[0]);
    for (let x = x0; x <= x1; x++) {
      let yt = -1, yb = -1;
      for (let y = 0; y < h; y++) if (lab[y * w + x] === id) { yt = y; break; }
      for (let y = h - 1; y >= 0; y--) if (lab[y * w + x] === id) { yb = y; break; }
      if (yt >= 0) { colT.push([x, yt]); colB.push([x, yb]); }
    }
    const trim = (arr, lo, hi) => { const L = hi - lo; return arr.filter(([v]) => v > lo + L * 0.15 && v < hi - L * 0.15); };
    const left = lineFit(trim(rowL, tl[1], bl[1]));
    const right = lineFit(trim(rowR, tr[1], brc[1]));
    const top = lineFit(trim(colT, tl[0], tr[0]));
    const bottom = lineFit(trim(colB, bl[0], brc[0]));
    // small-image lines → full-res lines (offset +0.5 px since mask pixel centres)
    const up = (L) => ({ a: L.a, b: scale * (L.b + 0.5 - 0.5 * L.a) }); // small-image pixel centres → full-res coords
    let lines = { left: up(left), right: up(right), top: up(top), bottom: up(bottom) };
    lines = refineLines(full, lines, bgm);
    const corners = [intersect(lines.left, lines.top), intersect(lines.right, lines.top), intersect(lines.right, lines.bottom), intersect(lines.left, lines.bottom)];
    // sanity: aspect ratio
    const wTop = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]);
    const wBot = Math.hypot(corners[2][0] - corners[3][0], corners[2][1] - corners[3][1]);
    const hL = Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]);
    const hR = Math.hypot(corners[2][0] - corners[1][0], corners[2][1] - corners[1][1]);
    const aspect = ((wTop + wBot) / 2) / ((hL + hR) / 2);
    const keystone = Math.max(Math.abs(wTop - wBot) / Math.max(wTop, wBot), Math.abs(hL - hR) / Math.max(hL, hR));
    const warnings = [];
    if (aspect < 0.66 && aspect > 0.5) warnings.push('This looks like a graded slab (taller than a card). Use Fix corners and drag the dots onto the card inside the slab.');
    else if (Math.abs(aspect - S.CARD_ASPECT) > 0.06) warnings.push(`Card shape looks off (${aspect.toFixed(3)} vs ${S.CARD_ASPECT.toFixed(3)}). Is the whole card in frame and not in a sleeve/top-loader? Check the corner dots.`);
    if (keystone > 0.06) warnings.push('Photo is noticeably angled. It was corrected, but a straight-down photo (your rig) is more accurate.');
    const cardWidthPx = (wTop + wBot) / 2;
    const bow = Math.max(...['left', 'right', 'top', 'bottom'].map((k) => lines[k].bow || 0)) / cardWidthPx * 63; // mm
    if (bow > 0.12) warnings.push(`Card edges look curved by ~${bow.toFixed(2)} mm (wide-angle lens distortion or a bent card). Step back and use 2× zoom; corner checks are unreliable on this photo.`);
    if (cardWidthPx < 600) warnings.push(`Card is only ${Math.round(cardWidthPx)} px wide in the photo. Get closer: at least 900 px wide gives about ±1 point centering accuracy.`);
    return { ok: true, corners, lines, bg: bgm, aspect, keystone, cardWidthPx, warnings, bowMM: bow };
  }

  function refineLines(full, lines, bgm, radius) { // sub-pixel edge refinement at full resolution
    const out = {}; const px = [0, 0, 0]; const [br, bg, bb] = bgm.color;
    const W = full.width, H = full.height;
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const L = lines[side], vert = side === 'left' || side === 'right';
      const outward = (side === 'left' || side === 'top') ? -1 : 1;
      // the extent of this side: find span from other lines
      const span = vert ? [intersect(L, lines.top)[1], intersect(L, lines.bottom)[1]] : [intersect(lines.left, L)[0], intersect(lines.right, L)[0]];
      const pts = [];
      const N = 80, R = radius || Math.max(6, Math.round(Math.max(W, H) / 640 * 4));
      for (let k = 0; k < N; k++) {
        const v = span[0] + (span[1] - span[0]) * (0.15 + 0.7 * k / (N - 1));
        const u0 = L.a * v + L.b;
        const prof = [];
        for (let s = -R; s <= R; s += 0.5) {
          const u = u0 + s * outward; // s>0 moves outward (to background)
          const [x, y] = vert ? [u, v] : [v, u];
          sample(full, x, y, px);
          prof.push(dist3(px[0], px[1], px[2], br, bg, bb));
        }
        // inside level (card) = first samples, outside = last samples
        const inside = median(prof.slice(0, 4)), outside = median(prof.slice(-4));
        if (inside - outside < bgm.thr * 0.6) continue;
        const half = (inside + outside) / 2;
        let found = null;
        for (let i = 1; i < prof.length; i++) if (prof[i - 1] >= half && prof[i] < half) {
          const f = (prof[i - 1] - half) / (prof[i - 1] - prof[i]);
          found = -R + (i - 1 + f) * 0.5; break;
        }
        if (found === null) continue;
        pts.push([v, u0 + found * outward]);
      }
      out[side] = pts.length > 15 ? lineFit(pts) : L;
      if (pts.length > 15) { // edge "bow": straight in the middle vs the ends? (lens distortion or a warped card)
        const F = out[side], n = pts.length, res = pts.map(([v, u]) => u - (F.a * v + F.b));
        const mid = median(res.slice(Math.floor(n / 3), Math.floor(2 * n / 3))), ends = median(res.slice(0, Math.floor(n / 4)).concat(res.slice(Math.floor(3 * n / 4))));
        out[side].bow = Math.abs(mid - ends);
      }
    }
    return out;
  }

  function morph(mask, w, h, r, dilate) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) { const xx = clamp(x + k, 0, w - 1); const m = mask[y * w + xx]; if (dilate ? m : !m) { v = dilate ? 1 : 0; break; } }
      tmp[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let k = -r; k <= r; k++) { const yy = clamp(y + k, 0, h - 1); const m = tmp[yy * w + x]; if (dilate ? m : !m) { v = dilate ? 1 : 0; break; } }
      out[y * w + x] = v;
    }
    return out;
  }

  function largestComponent(mask, w, h) {
    const labels = new Int32Array(w * h); let next = 0, best = 0, bestArea = 0;
    const stack = new Int32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || labels[i]) continue;
      next++; let sp = 0, area = 0; stack[sp++] = i; labels[i] = next;
      while (sp) {
        const p = stack[--sp]; area++;
        const x = p % w, y = (p / w) | 0;
        if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = next; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = next; stack[sp++] = p + w; }
      }
      if (area > bestArea) { bestArea = area; best = next; }
    }
    return best ? { labels, id: best, area: bestArea } : null;
  }

  /* ---------- 2. perspective warp ---------- */
  function solveHomography(src, dst) { // maps src points → dst points
    const A = [], bvec = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); bvec.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); bvec.push(v);
    }
    const n = 8;
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [bvec[c], bvec[p]] = [bvec[p], bvec[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue; const f = A[r][c] / A[c][c];
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]; bvec[r] -= f * bvec[c];
      }
    }
    const h = bvec.map((v, i) => v / A[i][i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }
  const applyH = (H, x, y) => { const z = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z]; };

  function warp(full, corners, W) {
    W = W || CONFIG.warpW; const Hh = Math.round(W / S.CARD_ASPECT);
    const dst = [[0, 0], [W, 0], [W, Hh], [0, Hh]];
    const Hm = solveHomography(dst, corners); // dst → src
    const out = makeImage(W, Hh), o = out.data, px = [0, 0, 0];
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const [sx, sy] = applyH(Hm, x + 0.5, y + 0.5);
      const i = (y * W + x) * 4;
      if (sx < 0 || sy < 0 || sx > full.width - 1 || sy > full.height - 1) { o[i + 3] = 255; continue; }
      sample(full, sx, sy, px); o[i] = px[0]; o[i + 1] = px[1]; o[i + 2] = px[2]; o[i + 3] = 255;
    }
    return { img: out, H: Hm, W, Hh };
  }

  /* ---------- 3. borders / centering ---------- */
  // side geometry in the warped card: returns pixel at (along, depth)
  function sideXY(side, W, H, along, depth) {
    switch (side) {
      // positions are continuous card coordinates; pixel i covers [i, i+1), so subtract 0.5 to sample
      case 'left': return [depth - 0.5, along - 0.5];
      case 'right': return [W - depth - 0.5, along - 0.5];
      case 'top': return [along - 0.5, depth - 0.5];
      default: return [along - 0.5, H - depth - 0.5];
    }
  }

  function walkProfile(img, side, along, depthMax, W, H) {
    const px = [0, 0, 0], prof = [];
    const vert = side === 'left' || side === 'right';
    for (let dd = 0; dd <= depthMax; dd += 0.5) {
      let r = 0, g = 0, b = 0;
      for (let o = -1; o <= 1; o++) { // average 3 neighbouring lines
        const [x, y] = sideXY(side, W, H, along + o, dd);
        sample(img, x, y, px); r += px[0]; g += px[1]; b += px[2];
      }
      prof.push([r / 3, g / 3, b / 3]);
    }
    return prof; // index i ↔ depth i*0.5
  }

  function measureSide(img, side, era, opts) {
    const W = img.width, H = img.height, L = (side === 'left' || side === 'right') ? H : W;
    const depthMax = Math.round(W * 0.17), refA = W * 0.009, refB = W * 0.016, start = W * 0.012;
    const N = 49, walks = [];
    const skips = (side === 'bottom' && era.skipBottom) ? era.skipBottom : [];
    const refs = [];
    for (let k = 0; k < N; k++) {
      const t = 0.1 + 0.8 * k / (N - 1);
      if (skips.some(([a, b]) => t >= a && t <= b)) { walks.push({ t, d: null, skipped: true }); continue; }
      const prof = walkProfile(img, side, t * L, depthMax, W, H);
      const ia = Math.round(refA * 2), ib = Math.round(refB * 2);
      const ref = [0, 1, 2].map((c) => median(prof.slice(ia, ib + 1).map((p) => p[c])));
      refs.push(ref);
      const dprof = prof.map((p) => dist3(p[0], p[1], p[2], ref[0], ref[1], ref[2]));
      const maxd = Math.max(...dprof.slice(Math.round(start * 2)));
      const thr = Math.max(era.colorThr || 34, maxd * 0.35);
      let hit = null;
      for (let i = Math.round(start * 2); i < dprof.length - 4; i++) {
        if (dprof[i] > thr && dprof[i + 1] > thr && dprof[i + 2] > thr && dprof[i + 3] > thr) { hit = i; break; }
      }
      if (hit === null) { walks.push({ t, d: null }); continue; }
      const plateau = median(dprof.slice(hit, hit + 5)), half = plateau / 2;
      let j = hit; while (j > 0 && dprof[j - 1] >= half) j--;
      let d = j * 0.5; // linear interpolation of the 50% crossing between samples j-1 and j
      if (j > 0 && dprof[j] !== dprof[j - 1]) d = (j - 1) * 0.5 + (half - dprof[j - 1]) / (dprof[j] - dprof[j - 1]) * 0.5;
      walks.push({ t, d });
    }
    // RANSAC line: d = a*t + b
    const pts = walks.filter((w) => w.d !== null);
    const tol = Math.max(1.3, W * 0.0018);
    let best = null; const rand = rng(12345 + side.length);
    for (let it = 0; it < 300 && pts.length >= 2; it++) {
      const p = pts[(rand() * pts.length) | 0], q = pts[(rand() * pts.length) | 0];
      if (p === q || Math.abs(p.t - q.t) < 0.15) continue;
      const a = (q.d - p.d) / (q.t - p.t), b = p.d - a * p.t;
      if (Math.abs(a) > W * 0.04) continue; // more than ~2.5 mm tilt across the card – not a border line
      const inl = pts.filter((w) => Math.abs(w.d - (a * w.t + b)) <= tol);
      // prefer more inliers; tie-break: the deeper line (printed text in a border is shallower than the frame)
      const score = inl.length + (a * 0.5 + b) / (W * 10);
      if (!best || score > best.score) best = { a, b, inl, score };
    }
    const used = walks.filter((w) => !w.skipped).length;
    if (!best || best.inl.length < Math.max(5, used * 0.3)) return { side, ok: false, walks, inlierFrac: best ? best.inl.length / used : 0 };
    // least squares on inliers
    let st = 0, sd = 0, stt = 0, std = 0; const n = best.inl.length;
    for (const w of best.inl) { st += w.t; sd += w.d; stt += w.t * w.t; std += w.t * w.d; }
    const den = n * stt - st * st, a = den ? (n * std - st * sd) / den : 0, b = (sd - a * st) / n;
    const resid = best.inl.map((w) => Math.abs(w.d - (a * w.t + b)));
    const refColor = [0, 1, 2].map((c) => median(refs.map((r) => r[c])));
    const refSpread = median(refs.map((r) => dist3(r[0], r[1], r[2], refColor[0], refColor[1], refColor[2])));
    return { side, ok: true, refSpread, a, b, walks, inliers: n, inlierFrac: n / used, rms: Math.sqrt(resid.reduce((s, v) => s + v * v, 0) / n), refColor, at: (t) => a * t + b };
  }

  function guessEra(sides) {
    const cols = ['left', 'right', 'top'].map((s) => sides[s]).filter((s) => s && s.ok).map((s) => s.refColor);
    if (cols.length < 2) return 'fullart';
    // a printed border is one flat colour; artwork running to the edge is not
    const spread = median(['left', 'right', 'top'].map((s) => sides[s]).filter((s) => s && s.ok).map((s) => s.refSpread));
    if (spread > 11) return 'fullart';
    const [r, g, b] = [0, 1, 2].map((c) => median(cols.map((x) => x[c])));
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
    if (r > 140 && g > 110 && b < (r + g) / 2 * 0.65) return 'yellow';
    if (sat < 0.16 && mx > 120) return 'silver';
    return 'auto';
  }

  function centeringFromSides(sides, W) {
    const mm = 63 / W; const res = { lr: null, tb: null };
    const ts = []; for (let i = 0; i <= 18; i++) ts.push(0.05 + 0.9 * i / 18);
    const axis = (A, B) => {
      if (!A || !B || !A.ok || !B.ok) return null;
      const shares = ts.map((t) => { const a = A.at(t), b = B.at(t); return { t, share: 100 * a / (a + b), a, b }; });
      const mid = shares[9];
      const worst = shares.reduce((m, s) => (Math.abs(s.share - 50) > Math.abs(m.share - 50) ? s : m));
      const fmt = (s) => s.share >= 50 ? `${s.share.toFixed(1)}/${(100 - s.share).toFixed(1)}` : `${(100 - s.share).toFixed(1)}/${s.share.toFixed(1)}`;
      return {
        center: Math.max(mid.share, 100 - mid.share), worst: Math.max(worst.share, 100 - worst.share),
        centerText: fmt(mid), worstText: fmt(worst), heavySide: mid.share > 50 ? 'first' : 'second',
        mmA: mid.a * mm, mmB: mid.b * mm, tilt: Math.abs((A.at(0.95) - B.at(0.95)) - (A.at(0.05) - B.at(0.05))) * mm,
      };
    };
    res.lr = axis(sides.left, sides.right); res.tb = axis(sides.top, sides.bottom);
    if (res.lr) res.lr.heavySide = res.lr.heavySide === 'first' ? 'left' : 'right';
    if (res.tb) res.tb.heavySide = res.tb.heavySide === 'first' ? 'top' : 'bottom';
    const vals = [res.lr, res.tb].filter(Boolean).map((a) => a.worst);
    res.worst = vals.length ? Math.max(...vals) : null;
    res.better = vals.length === 2 ? Math.min(...vals) : null;
    return res;
  }

  function measureBorders(img, eraKey, manual) {
    let era = S.ERAS[eraKey] || S.ERAS.auto; let guessed = null;
    const sides = {};
    for (const s of ['left', 'right', 'top', 'bottom']) sides[s] = measureSide(img, s, era);
    if (eraKey === 'auto') {
      guessed = guessEra(sides);
      if (guessed !== 'auto') { era = S.ERAS[guessed]; for (const s of ['left', 'right', 'top', 'bottom']) sides[s] = measureSide(img, s, era); }
    }
    if (manual) for (const s of Object.keys(manual)) { const v = manual[s]; sides[s] = { side: s, ok: true, manual: true, a: 0, b: v, at: () => v, inlierFrac: 1, rms: 0, walks: [] }; }
    const W = img.width, warnings = [];
    for (const s of Object.values(sides)) {
      if (!s.ok) { warnings.push(`Couldn't find the inner border on the ${s.side} side — drag that line by hand.`); continue; }
      const frac = s.at(0.5) / W;
      if (era.expect && !s.manual && (frac < era.expect.min * 0.7 || frac > era.expect.max * 1.3)) warnings.push(`${s.side} border reads ${(frac * 63).toFixed(2)} mm, unusual for this era — check the line.`);
    }
    if (era.noBorder) warnings.push('Full-art/borderless card: centering is judged on the frame lines, which the auto reader can misplace. Check the four lines.');
    const c = centeringFromSides(sides, W);
    const conf = Object.values(sides).reduce((m, s) => Math.min(m, s.ok ? s.inlierFrac : 0), 1);
    return { sides, centering: c, era: guessed || eraKey, eraLabel: era.label, eraNotes: era.notes, warnings, conf };
  }

  /* ---------- 4. edges + corners ---------- */
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
  function isWhitening(p, ref, bg) {
    const L = lum(p[0], p[1], p[2]), Lr = lum(ref[0], ref[1], ref[2]);
    return L > Math.max(Lr + 26, 150) && Math.min(p[0], p[1], p[2]) > 150 && dist3(p[0], p[1], p[2], ref[0], ref[1], ref[2]) > 42 && dist3(p[0], p[1], p[2], bg[0], bg[1], bg[2]) > 40;
  }

  function sideRef(borders, side) { const sd = borders && borders.sides[side]; return sd && sd.ok && sd.refColor ? sd.refColor : null; }

  function inspectEdges(img, bg, borders) {
    const W = img.width, H = img.height, mmpx = 63 / W, px = [0, 0, 0];
    const depth = Math.max(4, Math.round(W * 0.011));
    const out = {}; const marks = [];
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const L = (side === 'left' || side === 'right') ? H : W;
      let hits = 0, total = 0, run = 0, longest = 0; const sref = sideRef(borders, side);
      for (let a = Math.round(L * 0.08); a < L * 0.92; a++) {
        // reference = the border colour this side was measured with (robust to text printed in the border)
        let ref = sref;
        if (!ref) { const refs = []; for (let dd = W * 0.012; dd <= W * 0.02; dd += 2) { const [x, y] = sideXY(side, W, H, a, dd); refs.push(sample(img, x, y, [0, 0, 0])); } ref = [0, 1, 2].map((c) => median(refs.map((r) => r[c]))); }
        let white = 0;
        for (let dd = 0.5; dd <= depth; dd += 1) { const [x, y] = sideXY(side, W, H, a, dd); sample(img, x, y, px); if (isWhitening(px, ref, bg)) white++; }
        total++;
        if (white >= 2) { hits++; run++; longest = Math.max(longest, run); if (hits % 6 === 1) marks.push({ side, a }); } else run = 0;
      }
      out[side] = { frac: hits / total, lengthMM: hits * mmpx, longestMM: longest * mmpx };
    }
    const worst = Math.max(...Object.values(out).map((s) => s.frac));
    const totalMM = Object.values(out).reduce((s, v) => s + v.lengthMM, 0);
    return { sides: out, worst, totalMM, marks };
  }

  function inspectCorners(img, bg, bgThr, borders) {
    const W = img.width, H = img.height, mm = 63 / W, mm2 = mm * mm, px = [0, 0, 0];
    const r = CONFIG.cornerRadiusMM / mm, s = Math.round(r * 2.2), tol = 0.3 / mm;
    const out = {};
    const corners = { tl: [0, 0, 1, 1], tr: [W, 0, -1, 1], br: [W, H, -1, -1], bl: [0, H, 1, -1] };
    for (const [name, [cx, cy, sx, sy]] of Object.entries(corners)) {
      // reference border colour just inside the corner along both edges
      const sv = name[0] === 't' ? 'top' : 'bottom', sh = name[1] === 'l' ? 'left' : 'right';
      const r1 = sideRef(borders, sv), r2 = sideRef(borders, sh);
      let ref;
      if (r1 || r2) ref = r1 && r2 ? [0, 1, 2].map((c) => (r1[c] + r2[c]) / 2) : (r1 || r2);
      else { const refs = []; for (let k = 0; k < 6; k++) { refs.push(sample(img, cx + sx * (s + k * 2), cy + sy * W * 0.015, [0, 0, 0])); refs.push(sample(img, cx + sx * W * 0.015, cy + sy * (s + k * 2), [0, 0, 0])); } ref = [0, 1, 2].map((c) => median(refs.map((q) => q[c]))); }
      // classify the corner square, then flood-fill background inward from outside the ideal outline:
      // only background pixels CONNECTED to the outside count as missing card (dark artwork doesn't).
      const ins = new Float32Array(s * s), isBg = new Uint8Array(s * s), seen = new Uint8Array(s * s), q = [];
      let white = 0, missing = 0;
      for (let v = 0; v < s; v++) for (let u = 0; u < s; u++) {
        const k = v * s + u;
        ins[k] = (u < r && v < r) ? r - Math.hypot(r - u - 0.5, r - v - 0.5) : Math.min(u + 0.5, v + 0.5);
        sample(img, cx + sx * (u + 0.5), cy + sy * (v + 0.5), px);
        isBg[k] = dist3(px[0], px[1], px[2], bg[0], bg[1], bg[2]) < bgThr * 0.8 ? 1 : 0;
        if (ins[k] < 0 && isBg[k]) { seen[k] = 1; q.push(k); }
        else if (!isBg[k] && ins[k] >= 0 && ins[k] < W * 0.012 && isWhitening(px, ref, bg)) white++;
      }
      while (q.length) {
        const k = q.pop(), u = k % s, v = (k / s) | 0;
        if (ins[k] > tol) missing++;
        for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const uu = u + du, vv = v + dv; if (uu < 0 || vv < 0 || uu >= s || vv >= s) continue;
          const kk = vv * s + uu; if (!seen[kk] && isBg[kk] && ins[kk] < 1.5 / mm) { seen[kk] = 1; q.push(kk); }
        }
      }
      const missMM2 = missing * mm2, whiteMM2 = white * mm2;
      out[name] = { missingMM2: missMM2, whiteMM2, wear: missMM2 + whiteMM2 * 1.5 };
    }
    const wears = Object.values(out).map((c) => c.wear);
    return { corners: out, worst: Math.max(...wears), worn: wears.filter((w) => w > 0.3).length };
  }

  /* ---------- 5. surface ---------- */
  function grayHalf(img) {
    const w = img.width >> 1, h = img.height >> 1, g = new Float32Array(w * h), d = img.data, W = img.width;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = ((2 * y + oy) * W + 2 * x + ox) * 4; s += lum(d[i], d[i + 1], d[i + 2]); }
      g[y * w + x] = s / 4;
    }
    return { g, w, h };
  }
  function boxBlur(g, w, h, r) {
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
    return out;
  }

  function blur1D(g, w, h, r, vertical) {
    const out = new Float32Array(w * h);
    if (vertical) for (let x = 0; x < w; x++) { let acc = 0, n = 0; for (let y = -r; y < h + r; y++) { if (y + r < h) { acc += g[(y + r) * w + x]; n++; } if (y - r - 1 >= 0) { acc -= g[(y - r - 1) * w + x]; n--; } if (y >= 0 && y < h) out[y * w + x] = acc / n; } }
    else for (let y = 0; y < h; y++) { let acc = 0, n = 0; for (let x = -r; x < w + r; x++) { if (x + r < w) { acc += g[y * w + x + r]; n++; } if (x - r - 1 >= 0) { acc -= g[y * w + x - r - 1]; n--; } if (x >= 0 && x < w) out[y * w + x] = acc / n; } }
    return out;
  }

  function inspectSurface(img, borders) {
    const { g, w, h } = grayHalf(img), W = img.width, f = 0.5; // half-res scale
    const blur = boxBlur(g, w, h, 4);
    // In the side borders compare each pixel with its neighbours ALONG the border (1-D blur), so the
    // sharp border→frame edge running parallel to it doesn't show up as a defect.
    const blurV = blur1D(g, w, h, 7, true), blurH = blur1D(g, w, h, 7, false);
    const res = new Float32Array(w * h); for (let i = 0; i < w * h; i++) res[i] = g[i] - blur[i];
    // border zone mask (where the print is a flat colour so defects stand out)
    const zone = new Uint8Array(w * h); const sides = borders.sides;
    const outer = Math.ceil(W * 0.016 * f), corner = W * 0.085 * f, margin = W * 0.004 * f + 1.5;
    const ok = ['left', 'right', 'top', 'bottom'].every((s) => sides[s] && sides[s].ok) && !(S.ERAS[borders.era] || {}).noBorder;
    // (full-art / textured borders are excluded above: their "border" is artwork)
    if (ok) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if ((x < corner || x > w - corner) && (y < corner || y > h - corner)) continue;
        const ty = y / h, tx = x / w;
        const dl = sides.left.at(ty) * f - margin, dr = sides.right.at(ty) * f - margin, dt = sides.top.at(tx) * f - margin, db = sides.bottom.at(tx) * f - margin;
        let z = 0;
        if (x >= outer && x < dl && y >= outer && y < h - outer) z = 1;
        else if (x <= w - 1 - outer && x > w - 1 - dr && y >= outer && y < h - outer) z = 2;
        else if (y >= outer && y < dt && x >= outer && x < w - outer) z = 3;
        else if (y <= h - 1 - outer && y > h - 1 - db && x >= outer && x < w - outer) z = 4;
        zone[y * w + x] = z;
      }
    }
    for (let i = 0; i < w * h; i++) { const z = zone[i]; if (z === 1 || z === 2) res[i] = g[i] - blurV[i]; else if (z) res[i] = g[i] - blurH[i]; }
    const zr = []; for (let i = 0; i < w * h; i++) if (zone[i]) zr.push(Math.abs(res[i]));
    const sigma = zr.length ? Math.max(1.5, median(zr) * 1.4826) : 3;
    const thr = Math.max(9, sigma * 5);
    const anom = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (zone[i] && Math.abs(res[i]) > thr) anom[i] = 1;
    // printed text in the bottom border is "allowed": drop anomalies in skipped regions
    const era = S.ERAS[borders.era] || {};
    // eras that print text in the bottom border: don't judge the bottom border at all (text ≠ print spots)
    if (era.skipBottom) for (let i = 0; i < w * h; i++) if (zone[i] === 4) anom[i] = 0;
    // components
    const lab = new Int32Array(w * h); let id = 0; const comps = []; const st = [];
    for (let i = 0; i < w * h; i++) {
      if (!anom[i] || lab[i]) continue; id++; st.length = 0; st.push(i); lab[i] = id; const P = [];
      while (st.length) {
        const p = st.pop(); P.push(p); const x = p % w, y = (p / w) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx; if (anom[q] && !lab[q]) { lab[q] = id; st.push(q); }
        }
      }
      if (P.length < 3) continue;
      let mx = 0, my = 0; for (const p of P) { mx += p % w; my += (p / w) | 0; } mx /= P.length; my /= P.length;
      let cxx = 0, cyy = 0, cxy = 0; for (const p of P) { const dx = p % w - mx, dy = ((p / w) | 0) - my; cxx += dx * dx; cyy += dy * dy; cxy += dx * dy; }
      cxx /= P.length; cyy /= P.length; cxy /= P.length;
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = Math.max(0.05, tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det)));
      const lengthPx = Math.sqrt(12 * l1), elong = Math.sqrt(l1 / l2);
      comps.push({ x: mx / f, y: my / f, area: P.length, lengthMM: lengthPx / f * 63 / W, elong, zone: zone[P[0]], pix: P });
    }
    let scratches = comps.filter((c) => c.lengthMM > 2.5 && c.elong > 3.5);
    let spots = comps.filter((c) => !scratches.includes(c) && c.area >= 4);
    // A faint scratch running along a border breaks into a dotted chain of small marks.
    // Chain marks that sit within 2.5 mm of each other; a chain >= 3 marks long and > 4 mm end-to-end is a scratch.
    {
      const mmpx = 63 / W, n = spots.length, par = spots.map((_, i) => i);
      const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) * mmpx < 2.5) par[find(i)] = find(j);
      const groups = {}; spots.forEach((c, i) => (groups[find(i)] = groups[find(i)] || []).push(c));
      const keep = [];
      for (const g of Object.values(groups)) {
        let span = 0; for (const a of g) for (const b of g) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y) * mmpx);
        if (g.length >= 3 && span > 4) scratches.push({ x: g.reduce((s, c) => s + c.x, 0) / g.length, y: g.reduce((s, c) => s + c.y, 0) / g.length, area: g.reduce((s, c) => s + c.area, 0), lengthMM: span, elong: 10, chain: g.length });
        else keep.push(...g);
      }
      spots = keep;
    }
    // crease: Hough over anomaly pixels; a line supported in >= 2 different border zones that is not parallel to an edge
    const creases = [];
    const pts = []; for (let i = 0; i < w * h; i++) if (anom[i]) pts.push(i);
    if (pts.length > 20) {
      const nT = 180, diag = Math.ceil(Math.hypot(w, h)), nR = diag + 1; const acc = new Uint16Array(nT * nR);
      const cs = [], sn = []; for (let t = 0; t < nT; t++) { cs.push(Math.cos(t * Math.PI / nT)); sn.push(Math.sin(t * Math.PI / nT)); }
      for (const p of pts) { const x = p % w, y = (p / w) | 0; for (let t = 0; t < nT; t++) { const r = Math.round((x * cs[t] + y * sn[t]) / 2) + (nR >> 1); acc[t * nR + r]++; } }
      const used = new Set();
      for (let k = 0; k < 4; k++) {
        let bi = -1, bv = 14;
        for (let i = 0; i < acc.length; i++) if (acc[i] > bv && !used.has(i)) { bv = acc[i]; bi = i; }
        if (bi < 0) break;
        const t = (bi / nR) | 0, r = (bi % nR - (nR >> 1)) * 2;
        for (let dt = -4; dt <= 4; dt++) for (let dr = -3; dr <= 3; dr++) { const tt = (t + dt + nT) % nT, rr = bi % nR + dr; if (rr >= 0 && rr < nR) used.add(tt * nR + rr); }
        const deg = t * 180 / nT; const nearAxis = Math.min(deg % 90, 90 - (deg % 90)) < 4;
        const zs = new Set(); let support = 0;
        for (const p of pts) { const x = p % w, y = (p / w) | 0; if (Math.abs(x * cs[t] + y * sn[t] - r) <= 1.5) { zs.add(zone[p]); support++; } }
        // evidence that the line continues through the artwork
        let along = 0, n = 0;
        for (let s = -diag; s <= diag; s += 2) {
          const x = r * cs[t] - s * sn[t], y = r * sn[t] + s * cs[t];
          if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue; const i = (y | 0) * w + (x | 0);
          if (zone[i]) continue; n++;
          const on = Math.abs(res[i]); const off = (Math.abs(res[i + 3 * w]) + Math.abs(res[i - 3 * w]) + Math.abs(res[i + 3]) + Math.abs(res[i - 3])) / 4;
          if (on > off * 1.6 && on > thr * 0.5) along++;
        }
        const cont = n ? along / n : 0;
        if (!nearAxis && zs.size >= 2 && support >= 18) creases.push({ angle: deg, rho: r / f, support, zones: zs.size, continuation: cont, strong: cont > 0.25 || zs.size >= 3 });
      }
    }
    for (const c of creases) for (const sc of scratches.slice()) {
      // components that lie on a crease are part of the crease, not separate scratches
      const t = c.angle * Math.PI / 180; const d = Math.abs(sc.x * Math.cos(t) + sc.y * Math.sin(t) - c.rho);
      if (d < 6) scratches.splice(scratches.indexOf(sc), 1);
    }
    for (const c of creases) for (const sp of spots.slice()) {
      const t = c.angle * Math.PI / 180; if (Math.abs(sp.x * Math.cos(t) + sp.y * Math.sin(t) - c.rho) < 6) spots.splice(spots.indexOf(sp), 1);
    }
    // glare + sharpness over the whole card
    const d = img.data; let glare = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 248 && d[i + 1] > 248 && d[i + 2] > 248) glare++;
    const glareFrac = glare / (d.length / 4);
    let lap = 0, ln = 0;
    for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) { const i = y * w + x; const v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; lap += v * v; ln++; }
    const sharp = Math.sqrt(lap / ln);
    const clean = (c) => ({ x: c.x, y: c.y, lengthMM: +c.lengthMM.toFixed(2), area: c.area });
    return { checked: ok, sigma, spots: spots.map(clean), scratches: scratches.map(clean), creases, glareFrac, sharpness: sharp };
  }

  /* ---------- 6. grading ---------- */
  const step = (v, steps) => { for (const [lim, g] of steps) if (v <= lim) return g; return steps[steps.length - 1][1]; };
  const floorHalf = (v) => Math.floor(v * 2 + 1e-6) / 2;

  function centeringGrade(company, front, back, frontBetter) {
    const tab = S.STANDARDS[company].centering, tol = CONFIG.phoneTolerance;
    for (const row of tab) {
      const fOk = front == null || front - tol <= row.front;
      const bOk = back == null || back - tol <= row.back;
      let extra = true;
      if (company === 'BGS' && row.grade === 9.5 && frontBetter != null) extra = frontBetter - tol <= 52;
      if (fOk && bOk && extra) return { grade: row.grade, label: row.label, row };
    }
    return { grade: 1, label: 'off-centre' };
  }

  function borderline(company, front) { // within 1.5 points of the next threshold up
    if (front == null) return false;
    return S.STANDARDS[company].centering.some((r) => Math.abs(front - r.front) < 1.5);
  }

  function gradeReport(front, back) {
    const reasons = [];
    const fC = front && front.borders ? front.borders.centering : null, bC = back && back.borders ? back.borders.centering : null;
    const fw = fC ? fC.worst : null, bw = bC ? bC.worst : null, fb = fC ? fC.better : null;
    // condition subgrades: worst of front and back
    const both = [front, back].filter(Boolean);
    const cornerWorst = Math.max(...both.map((s) => s.corners.worst));
    const cornersWorn = Math.max(...both.map((s) => s.corners.worn));
    let corners = step(cornerWorst, CONFIG.cornerSteps); if (cornersWorn >= 3) corners = Math.max(1, corners - 0.5);
    const edgeWorst = Math.max(...both.map((s) => s.edges.worst));
    const edges = step(edgeWorst, CONFIG.edgeSteps);
    const spotN = both.reduce((n, s) => n + s.surface.spots.length, 0);
    const scrN = both.reduce((n, s) => n + s.surface.scratches.length, 0);
    const creaseList = both.flatMap((s) => s.surface.creases);
    let surface = Math.min(step(spotN, CONFIG.spotSteps), step(scrN, CONFIG.scratchSteps));
    if (creaseList.length) surface = Math.min(surface, creaseList.some((c) => c.strong) ? CONFIG.heavyCreaseGrade : CONFIG.creaseGrade);
    const subs = { corners, edges, surface };
    if (cornerWorst > 0.15) reasons.push(`Worst corner shows ≈${cornerWorst.toFixed(2)} mm² of wear/whitening.`);
    if (edgeWorst > 0.006) reasons.push(`Edge whitening along ${(edgeWorst * 100).toFixed(1)}% of the worst edge.`);
    if (spotN) reasons.push(`${spotN} print spot/speck${spotN > 1 ? 's' : ''} found in the borders.`);
    if (scrN) reasons.push(`${scrN} line/scratch mark${scrN > 1 ? 's' : ''} found in the borders.`);
    if (creaseList.length) reasons.push(`Possible crease (straight line crossing ${creaseList[0].zones} border sides) — confirm under angled light.`);
    const min = Math.min(corners, edges, surface), avg = (corners + edges + surface) / 3;
    const out = {};
    // PSA
    {
      const cg = centeringGrade('PSA', fw, bw);
      let cond = Math.floor(0.65 * min + 0.35 * avg + 1e-6 + CONFIG.bias.PSA);
      cond = clamp(cond, 1, 10);
      const g = Math.min(cond, cg.grade);
      const why = g === cg.grade && cg.grade < cond ? `Centering caps PSA at ${cg.grade} (front ${fw ? fw.toFixed(1) : '?'}/${fw ? (100 - fw).toFixed(1) : '?'}${bw ? `, back ${bw.toFixed(1)}/${(100 - bw).toFixed(1)}` : ''}).` : `Condition limits PSA to ${cond}.`;
      out.PSA = { grade: g, centeringCap: cg.grade, condition: cond, why, borderline: borderline('PSA', fw), note: fw && g === 10 && fw > S.STANDARDS.PSA.safeTen ? 'Front is between 55/45 and 60/40 — PSA allows it, but 10s here are not guaranteed.' : '' };
    }
    // BGS
    {
      const cg = centeringGrade('BGS', fw, bw, fb);
      const sub = { centering: Math.min(10, cg.grade), corners, edges, surface };
      const vals = Object.values(sub); const lo = Math.min(...vals);
      let overall = floorHalf(vals.reduce((a, b) => a + b, 0) / 4 + CONFIG.bias.BGS);
      overall = Math.min(overall, lo + 1); // Beckett never lets the overall run far ahead of the lowest subgrade
      if (overall >= 9.5 && (vals.filter((v) => v >= 9.5).length < 3 || lo < 9)) overall = 9;
      const black = vals.every((v) => v >= 10);
      out.BGS = { grade: black ? 10 : overall, black, sub, why: black ? 'All four subgrades read 10 → Black Label territory.' : `Overall ≈ average of subgrades, capped at lowest (${lo}) + 1.`, borderline: borderline('BGS', fw) };
    }
    // CGC
    {
      const cg = centeringGrade('CGC', fw, bw);
      let cond = floorHalf(0.65 * min + 0.35 * avg + CONFIG.bias.CGC); cond = clamp(cond, 1, 10);
      let g = Math.min(cond, cg.grade);
      let label = g === 10 ? 'Gem Mint 10' : `${g}`;
      if (cond >= 10 && cg.grade >= 10.5 && min >= 10) { g = 10; label = 'Pristine 10'; }
      if (g > 10) g = 10;
      out.CGC = { grade: g, label, centeringCap: Math.min(cg.grade, 10), condition: cond, why: cg.grade < cond ? `Centering caps CGC at ${Math.min(10, cg.grade)}.` : `Condition limits CGC to ${cond}.`, borderline: borderline('CGC', fw) };
    }
    // confidence
    const warn = [];
    let conf = 1;
    for (const s of both) {
      conf = Math.min(conf, s.borders.conf);
      if (s.surface.glareFrac > 0.01) { warn.push(`${s.label}: glare on ${(s.surface.glareFrac * 100).toFixed(1)}% of the card — glare hides scratches and fakes whitening.`); conf *= 0.8; }
      if (s.surface.sharpness < 3) { warn.push(`${s.label}: photo looks soft/blurry — surface and edge checks are unreliable.`); conf *= 0.7; }
      if (s.card && s.card.cardWidthPx < 600) conf *= 0.75;
      if (s.card && s.card.bowMM > 0.12) conf *= 0.6;
      const c = s.borders.centering, tilt = Math.max(c.lr ? c.lr.tilt : 0, c.tb ? c.tb.tilt : 0);
      if (tilt > 0.25) reasons.push(`${s.label}: print sits crooked on the card ("diamond cut") — the border difference changes by ~${tilt.toFixed(2)} mm from one end to the other. Graders judge the worst point, so the worst reading is used.`);
      if (!s.surface.checked) warn.push(`${s.label}: surface check skipped (no clean border to inspect).`);
    }
    if (!back) { warn.push('No back photo: back centering, back edges and back corners were not checked (back whitening is the #1 thing that knocks Pokémon cards out of 10).'); conf *= 0.8; }
    const level = conf > 0.7 ? 'High' : conf > 0.45 ? 'Medium' : 'Low';
    return { subs, companies: out, reasons, warnings: warn, confidence: { score: +conf.toFixed(2), level } };
  }

  /* Hand-placed corners are only as good as a fingertip (±4 px ≈ ±2 centering points), so snap each
   * side to the real card edge nearby, using the colour just outside that edge as "background"
   * (inside a slab that's plastic over whatever is behind it, not the table). */
  function snapCorners(full, corners) {
    const L = (p, q, vert) => vert ? { a: (q[0] - p[0]) / (q[1] - p[1]), b: p[0] - (q[0] - p[0]) / (q[1] - p[1]) * p[1] } : { a: (q[1] - p[1]) / (q[0] - p[0]), b: p[1] - (q[1] - p[1]) / (q[0] - p[0]) * p[0] };
    const [tl, tr, br, bl] = corners;
    const lines = { left: L(tl, bl, true), right: L(tr, br, true), top: L(tl, tr, false), bottom: L(bl, br, false) };
    const cw = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), off = Math.max(6, cw * 0.025);
    const out = [], px = [0, 0, 0];
    for (const [p, q, nx, ny] of [[tl, bl, -1, 0], [tr, br, 1, 0], [tl, tr, 0, -1], [bl, br, 0, 1]]) {
      for (let k = 0.2; k <= 0.8; k += 0.05) { sample(full, p[0] + (q[0] - p[0]) * k + nx * off, p[1] + (q[1] - p[1]) * k + ny * off, px); out.push(px.slice()); }
    }
    const color = [0, 1, 2].map((c) => median(out.map((o) => o[c])));
    const spread = pct(out.map((o) => dist3(o[0], o[1], o[2], color[0], color[1], color[2])), 0.9);
    const bgm = { color, spread, thr: Math.max(25, spread * 1.6 + 10) };
    const ref = refineLines(full, lines, bgm, Math.max(6, Math.round(cw * 0.012)));
    const moved = ['left', 'right', 'top', 'bottom'].every((k) => {
      const a = lines[k], b = ref[k]; return Math.abs((a.a * 0.5 + a.b) - (b.a * 0.5 + b.b)) < cw * 0.03 && Math.abs(a.a - b.a) < 0.03;
    });
    const use = moved ? ref : lines;
    const c = [intersect(use.left, use.top), intersect(use.right, use.top), intersect(use.right, use.bottom), intersect(use.left, use.bottom)];
    return { ok: true, corners: c, lines: use, bg: bgm, warnings: moved ? [] : ['Corners were used exactly as placed (couldn’t find a clear card edge near them).'], manual: true, snapped: moved };
  }

  /* ---------- orchestration ---------- */
  function analyzeSide(full, opts) {
    opts = opts || {};
    let card = opts.corners ? snapCorners(full, opts.corners) : findCard(full);
    if (!card.ok) return { ok: false, error: card.reason };
    if (card.manual) {
      const c = card.corners; card.cardWidthPx = (Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) + Math.hypot(c[2][0] - c[3][0], c[2][1] - c[3][1])) / 2;
    }
    const wp = warp(full, card.corners);
    const eraKey = opts.isBack ? 'back' : (opts.era || 'auto');
    const borders = measureBorders(wp.img, eraKey, opts.manualInner);
    if (opts.isBack) { borders.era = 'back'; borders.eraLabel = 'Card back'; borders.eraNotes = ''; }
    const bg = card.bg.color;
    const edges = inspectEdges(wp.img, bg, borders);
    const corners = inspectCorners(wp.img, bg, card.bg.thr, borders);
    const surface = inspectSurface(wp.img, borders);
    return { ok: true, label: opts.isBack ? 'Back' : 'Front', card, warped: wp, borders, edges, corners, surface };
  }

  function analyze(frontImg, backImg, opts) {
    opts = opts || {};
    const front = frontImg ? analyzeSide(frontImg, { era: opts.era, corners: opts.frontCorners, manualInner: opts.frontInner }) : null;
    const back = backImg ? analyzeSide(backImg, { isBack: true, corners: opts.backCorners, manualInner: opts.backInner }) : null;
    const errs = [front, back].filter((s) => s && !s.ok).map((s) => s.error);
    if (errs.length) return { ok: false, errors: errs, front, back };
    const report = gradeReport(front, back);
    return { ok: true, front, back, report };
  }

  S.ERAS.back = { label: 'Card back', colorThr: 26 };

  const api = { CONFIG, analyze, analyzeSide, findCard, warp, measureBorders, inspectEdges, inspectCorners, inspectSurface, gradeReport, centeringGrade, downscale, makeImage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CardGrader = api;
})(typeof self !== 'undefined' ? self : globalThis);
