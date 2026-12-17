/* Chaundoo Card Grader – UI. Everything stays in the browser. */
{
  const G = window.CardGrader, S = window.CGStandards;
  const $ = (id) => document.getElementById(id);
  const rt = (share) => { const a = Math.round(share); return `${a}/${100 - a}`; }; // 54.6 → "55/45"
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: keep in memory */ } },
  };
  const MAX_SIDE = 2600;
  const state = {
    imgs: { front: null, back: null }, src: { front: null, back: null },
    corners: { front: null, back: null }, inner: { front: {}, back: {} },
    result: null, side: 'front', mode: 'card', drag: null, editCorners: null,
    log: store.get('cg-log-v1', []), sampleName: '',
  };
  const cal = store.get('cg-cal-v1', null);
  if (cal) Object.assign(G.CONFIG.bias, cal);

  /* ---------- era select + standards table ---------- */
  $('era').innerHTML = Object.entries(S.ERAS).filter(([k]) => k !== 'back').map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
  {
    const rows = ['PSA', 'BGS', 'CGC'].map((c) => S.STANDARDS[c].centering.filter((r) => r.grade >= 7).map((r) => `<tr><td>${esc(S.STANDARDS[c].name)}</td><td>${esc(r.label)}</td><td class="n">${r.front > 50.9 ? r.front + '/' + (100 - r.front) : '50/50'}</td><td class="n">${r.back}/${100 - r.back}</td></tr>`).join('')).join('');
    $('std-table').innerHTML = `<thead><tr><th>Company</th><th>Grade</th><th>Front</th><th>Back</th></tr></thead><tbody>${rows}</tbody>`;
  }

  /* ---------- loading photos ---------- */
  function toImageData(imgEl) {
    const s = Math.min(1, MAX_SIDE / Math.max(imgEl.naturalWidth, imgEl.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(imgEl.naturalWidth * s); c.height = Math.round(imgEl.naturalHeight * s);
    const x = c.getContext('2d'); x.drawImage(imgEl, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height);
    return { width: d.width, height: d.height, data: d.data, canvas: c };
  }
  function loadURL(url) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; }); }
  async function setPhoto(side, url, name) {
    const im = await loadURL(url);
    state.imgs[side] = toImageData(im); state.src[side] = url;
    state.corners[side] = null; state.inner[side] = {};
    $('thumb-' + side).src = url; $('name-' + side).textContent = name;
  }
  for (const side of ['front', 'back']) {
    $('file-' + side).addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const url = URL.createObjectURL(f);
      try { await setPhoto(side, url, f.name); state.sampleName = ''; run(); } catch (err) { showError('That file could not be opened as an image.'); }
    });
  }

  /* ---------- running the analysis ---------- */
  function run() {
    if (!state.imgs.front && !state.imgs.back) return;
    $('busy').hidden = false;
    setTimeout(() => {
      try {
        const o = { era: $('era').value, frontCorners: state.corners.front, backCorners: state.corners.back, frontInner: nonEmpty(state.inner.front), backInner: nonEmpty(state.inner.back) };
        let res;
        if (state.imgs.front) res = G.analyze(state.imgs.front, state.imgs.back, o);
        else { const b = G.analyzeSide(state.imgs.back, { isBack: true, corners: o.backCorners, manualInner: o.backInner }); res = b.ok ? { ok: true, front: null, back: b, report: G.gradeReport(null, b) } : { ok: false, errors: [b.error] }; }
        state.result = res;
        if (!res.ok) { showError(res.errors.join(' ')); setMode('photo'); }
        else { if (!res[state.side]) state.side = res.front ? 'front' : 'back'; render(); }
      } catch (err) { showError('Something went wrong measuring this photo: ' + err.message); }
      $('busy').hidden = true;
    }, 30);
  }
  const nonEmpty = (o) => (o && Object.keys(o).length ? o : undefined);
  function showError(msg) {
    $('notes').innerHTML = `<li class="r">${esc(msg)}</li>`;
    $('grades').innerHTML = ''; $('subs').innerHTML = ''; $('centering').innerHTML = ''; $('conf').textContent = '–';
  }
  $('run').addEventListener('click', run);
  $('era').addEventListener('change', () => { state.inner.front = {}; run(); });

  /* ---------- drawing the bench ---------- */
  const cv = $('cv'), ctx = cv.getContext('2d');
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#d81f13';
  function sideRes() { return state.result && state.result.ok ? state.result[state.side] : null; }

  function drawCard() {
    const r = sideRes(); if (!r) { ctx.clearRect(0, 0, cv.width, cv.height); return; }
    const w = r.warped.img; cv.width = w.width; cv.height = w.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(w.data), w.width, w.height), 0, 0);
    const W = w.width, H = w.height, red = '#ff2a1a';
    // corner + edge findings
    ctx.lineWidth = 3;
    const cpos = { tl: [0, 0], tr: [W, 0], br: [W, H], bl: [0, H] };
    for (const [k, c] of Object.entries(r.corners.corners)) {
      const [x, y] = cpos[k]; const bad = c.wear > 0.3;
      ctx.strokeStyle = bad ? red : '#18c96f'; ctx.beginPath(); ctx.arc(x + (x ? -38 : 38), y + (y ? -38 : 38), 30, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = red; ctx.lineWidth = 4;
    for (const m of r.edges.marks) {
      ctx.beginPath();
      if (m.side === 'left') { ctx.moveTo(0, m.a); ctx.lineTo(14, m.a); } else if (m.side === 'right') { ctx.moveTo(W, m.a); ctx.lineTo(W - 14, m.a); }
      else if (m.side === 'top') { ctx.moveTo(m.a, 0); ctx.lineTo(m.a, 14); } else { ctx.moveTo(m.a, H); ctx.lineTo(m.a, H - 14); }
      ctx.stroke();
    }
    ctx.lineWidth = 2.5;
    for (const s of r.surface.spots) { ctx.beginPath(); ctx.arc(s.x, s.y, 12, 0, Math.PI * 2); ctx.stroke(); }
    for (const s of r.surface.scratches) { ctx.beginPath(); ctx.ellipse(s.x, s.y, 14, Math.max(16, s.lengthMM / 63 * W / 2 + 8), 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.setLineDash([10, 8]);
    for (const c of r.surface.creases) {
      const t = c.angle * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t), x0 = c.rho * ct, y0 = c.rho * st, L = W + H;
      ctx.beginPath(); ctx.moveTo(x0 + L * st, y0 - L * ct); ctx.lineTo(x0 - L * st, y0 + L * ct); ctx.stroke();
    }
    ctx.setLineDash([]);
    // measured inner border lines (draggable)
    const sides = r.borders.sides;
    for (const k of ['left', 'right', 'top', 'bottom']) {
      const s = sides[k]; if (!s || !s.ok) continue;
      ctx.strokeStyle = s.manual ? '#ffb000' : red; ctx.lineWidth = state.drag && state.drag.side === k ? 4 : 2.5;
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, d = s.at(t);
        const [x, y] = k === 'left' ? [d, t * H] : k === 'right' ? [W - d, t * H] : k === 'top' ? [t * W, d] : [t * W, H - d];
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    // ratio labels on the card
    const c = r.borders.centering; ctx.font = '600 26px Inter, sans-serif'; ctx.textAlign = 'center';
    const tag = (txt, x, y) => { const m = ctx.measureText(txt).width + 18; ctx.fillStyle = 'rgba(13,15,17,.82)'; ctx.fillRect(x - m / 2, y - 22, m, 34); ctx.fillStyle = '#fff'; ctx.fillText(txt, x, y + 4); };
    if (c.lr) tag(`L/R ${rt(c.lr.center)}`, W / 2, H * 0.5);
    if (c.tb) tag(`T/B ${rt(c.tb.center)}`, W / 2, H * 0.5 + 44);
  }

  function drawPhoto() {
    const im = state.imgs[state.side]; if (!im) return;
    cv.width = im.width; cv.height = im.height; ctx.drawImage(im.canvas, 0, 0);
    if (!state.editCorners) {
      const r = sideRes();
      state.editCorners = (state.corners[state.side] || (r && r.card.corners) || [[im.width * 0.2, im.height * 0.15], [im.width * 0.8, im.height * 0.15], [im.width * 0.8, im.height * 0.85], [im.width * 0.2, im.height * 0.85]]).map((p) => p.slice());
    }
    const P = state.editCorners, rad = Math.max(im.width, im.height) / 70;
    ctx.strokeStyle = '#ff2a1a'; ctx.lineWidth = rad / 4; ctx.beginPath();
    P.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
    for (const p of P) { ctx.fillStyle = 'rgba(255,42,26,.35)'; ctx.beginPath(); ctx.arc(p[0], p[1], rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  }

  function render() {
    state.mode === 'card' ? drawCard() : drawPhoto();
    const res = state.result; if (!res || !res.ok) return;
    const rep = res.report;
    $('conf').textContent = `${rep.confidence.level} confidence`; $('conf').className = 'conf ' + rep.confidence.level;
    $('card-title').textContent = state.sampleName || 'Projected grade';
    const co = rep.companies;
    const cell = (name, g, label, why, flag) => `<div class="g"><div class="co">${name}</div><div class="num">${esc(g)}</div><div class="why">${esc(label || '')} ${esc(why)}</div>${flag ? `<span class="flag">${esc(flag)}</span>` : ''}</div>`;
    $('grades').innerHTML =
      cell('PSA', co.PSA.grade, '', co.PSA.why, co.PSA.borderline ? 'Centering borderline' : co.PSA.note ? '55–60 zone' : '') +
      cell('Beckett', co.BGS.grade, co.BGS.black ? 'Black Label?' : '', co.BGS.why, co.BGS.borderline ? 'Centering borderline' : '') +
      cell('CGC', co.CGC.grade, co.CGC.label === 'Pristine 10' ? 'Pristine' : '', co.CGC.why, co.CGC.borderline ? 'Centering borderline' : '');
    const bs = co.BGS.sub;
    $('subs').innerHTML = [['Centering (BGS)', bs.centering], ['Corners', rep.subs.corners], ['Edges', rep.subs.edges], ['Surface', rep.subs.surface]].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('');
    // centering rows
    const rows = [];
    for (const side of ['front', 'back']) {
      const r = res[side]; if (!r) continue; const c = r.borders.centering;
      for (const [ax, a] of [['L/R', c.lr], ['T/B', c.tb]]) {
        if (!a) { rows.push(`<div class="crow"><b>${side === 'front' ? 'Front' : 'Back'} ${ax}</b><div class="meter"></div><span class="v">not found</span></div>`); continue; }
        const lim = side === 'front' ? 60 : 75, share = a.center, w = (share - 50) * 2;
        rows.push(`<div class="crow"><b>${side === 'front' ? 'Front' : 'Back'} ${ax}</b><div class="meter" title="red mark = PSA 10 limit"><i style="left:${50 - w / 2}%;width:${Math.max(1, w)}%"></i><u style="left:${50 + (lim - 50)}%"></u></div><span class="v">${rt(a.center)}${a.worst - a.center > 0.8 ? ` <small>worst ${rt(a.worst)}</small>` : ''} <small>${a.mmA.toFixed(2)} | ${a.mmB.toFixed(2)} mm</small></span></div>`);
      }
    }
    $('centering').innerHTML = rows.join('');
    const notes = [];
    const fr = res.front || res.back;
    if (fr && fr.borders.eraLabel) notes.push(`<li>Read as: ${esc(fr.borders.eraLabel)}${fr.borders.eraNotes ? '. ' + esc(fr.borders.eraNotes) : ''}</li>`);
    rep.reasons.forEach((t) => notes.push(`<li class="r">${esc(t)}</li>`));
    for (const s of [res.front, res.back]) if (s) [...(s.card.warnings || []), ...s.borders.warnings].forEach((t) => notes.push(`<li class="w">${esc(s.label)}: ${esc(t)}</li>`));
    rep.warnings.forEach((t) => notes.push(`<li class="w">${esc(t)}</li>`));
    if (!rep.reasons.length) notes.push('<li>No corner, edge or border-surface defects found. Still tilt the card under a light to check the artwork for scratches and dents.</li>');
    $('notes').innerHTML = notes.join('');
  }

  /* ---------- side / mode switches ---------- */
  $('side-seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; state.side = b.dataset.side; state.editCorners = null; syncSeg(); render(); });
  $('mode-seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; setMode(b.dataset.mode); });
  function setMode(m) { state.mode = m; state.editCorners = null; syncSeg(); render(); if (m === 'photo') drawPhoto(); }
  function syncSeg() {
    document.querySelectorAll('#side-seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.side === state.side));
    document.querySelectorAll('#mode-seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === state.mode));
    $('apply-corners').hidden = state.mode !== 'photo';
    $('hint').textContent = state.mode === 'photo' ? 'Drag the four dots onto the card’s corners (for a slab, the card inside it), then press Use these corners.' : 'Drag any red border line onto the art/frame edge to correct it (yellow = set by you). Circles mark corners (green clean, red worn), ticks mark edge whitening, rings mark spots and scratches.';
  }
  $('apply-corners').addEventListener('click', () => { if (!state.editCorners) return; state.corners[state.side] = state.editCorners; state.inner[state.side] = {}; setMode('card'); run(); });
  $('reset-lines').addEventListener('click', () => { state.inner = { front: {}, back: {} }; state.corners = { front: null, back: null }; run(); });

  /* ---------- dragging lines and corners ---------- */
  function pt(e) { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * cv.width, (e.clientY - b.top) / b.height * cv.height]; }
  cv.addEventListener('pointerdown', (e) => {
    const [x, y] = pt(e), tolPx = cv.width / 18;
    if (state.mode === 'photo' && state.editCorners) {
      let bi = -1, bd = Infinity; state.editCorners.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; bi = i; } });
      if (bd < cv.width / 8) { state.drag = { corner: bi }; cv.setPointerCapture(e.pointerId); }
      return;
    }
    const r = sideRes(); if (!r) return; const W = cv.width, H = cv.height, s = r.borders.sides;
    const cand = [['left', s.left && Math.abs(x - s.left.at(y / H))], ['right', s.right && Math.abs(W - x - s.right.at(y / H))], ['top', s.top && Math.abs(y - s.top.at(x / W))], ['bottom', s.bottom && Math.abs(H - y - s.bottom.at(x / W))]].filter((c) => c[1] !== undefined && c[1] !== false && !isNaN(c[1]));
    cand.sort((a, b) => a[1] - b[1]);
    if (cand.length && cand[0][1] < tolPx) { state.drag = { side: cand[0][0] }; cv.setPointerCapture(e.pointerId); }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!state.drag) return; const [x, y] = pt(e);
    if (state.drag.corner !== undefined) { state.editCorners[state.drag.corner] = [x, y]; drawPhoto(); return; }
    const r = sideRes(), W = cv.width, H = cv.height, k = state.drag.side;
    const d = k === 'left' ? x : k === 'right' ? W - x : k === 'top' ? y : H - y;
    r.borders.sides[k] = { side: k, ok: true, manual: true, a: 0, b: d, at: () => d, inlierFrac: 1, walks: [] };
    state.inner[state.side][k] = Math.max(1, d);
    drawCard();
  });
  const end = () => { if (!state.drag) return; const wasLine = state.drag.side; state.drag = null; if (wasLine) run(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);

  /* ---------- tabs ---------- */
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', x === b));
    for (const v of ['grade', 'log', 'help']) $('view-' + v).hidden = v !== b.dataset.view;
    $('loaders').hidden = b.dataset.view !== 'grade';
    if (b.dataset.view === 'log') renderLog();
  });

  /* ---------- log + calibration ---------- */
  $('save').addEventListener('click', () => {
    const res = state.result; if (!res || !res.ok) { $('save-msg').textContent = 'Grade a card first.'; return; }
    const c = (res.front || res.back).borders.centering, co = res.report.companies;
    const entry = {
      id: Date.now().toString(36), date: new Date().toLocaleDateString(), name: $('log-name').value.trim() || 'Unnamed card', mode: $('log-mode').value,
      front: c.lr && c.tb ? `${rt(c.lr.center)} · ${rt(c.tb.center)}` : '–',
      pred: { PSA: co.PSA.grade, BGS: co.BGS.grade, CGC: co.CGC.grade }, subs: res.report.subs, conf: res.report.confidence.level,
      bias: { ...G.CONFIG.bias }, actual: null,
    };
    state.log.unshift(entry); store.set('cg-log-v1', state.log);
    $('save-msg').textContent = entry.mode === 'blind' ? 'Saved. Now read the slab label and enter its real grade in Log & calibrate.' : 'Saved to your log.';
  });
  function renderLog() {
    const L = state.log;
    $('log-rows').innerHTML = L.length ? L.map((e) => `<tr><td>${esc(e.name)}<br><small>${esc(e.date)} · ${esc(e.conf)}</small></td><td>${e.mode === 'blind' ? 'Blind test' : 'Raw'}</td><td class="n">${esc(e.front)}</td><td class="n">${e.pred.PSA}</td><td class="n">${e.pred.BGS}</td><td class="n">${e.pred.CGC}</td><td><div class="row" style="gap:4px"><select data-co="${e.id}" aria-label="Company"><option value="">–</option>${['PSA', 'BGS', 'CGC'].map((k) => `<option ${e.actual && e.actual.co === k ? 'selected' : ''}>${k}</option>`).join('')}</select><input type="number" step="0.5" min="1" max="10" data-g="${e.id}" value="${e.actual && e.actual.g ? e.actual.g : ''}" aria-label="Real grade" style="width:5.5em"></div></td></tr>`).join('') : '<tr><td colspan="7">No saved cards yet. Grade one and press Save.</td></tr>';
    renderStats();
  }
  function renderStats() {
    const L = state.log;
    const done = L.filter((e) => e.actual && e.actual.co && e.actual.g);
    const st = ['PSA', 'BGS', 'CGC'].map((k) => {
      const d = done.filter((e) => e.actual.co === k); if (!d.length) return { k, n: 0 };
      const err = d.map((e) => e.pred[k] - e.actual.g);
      return { k, n: d.length, mae: err.reduce((a, b) => a + Math.abs(b), 0) / d.length, bias: err.reduce((a, b) => a + b, 0) / d.length, exact: d.filter((e, i) => Math.abs(err[i]) < 0.25).length };
    });
    $('stats').innerHTML = st.map((s) => `<div><small>${s.k} · ${s.n} graded</small><b>${s.n ? '±' + s.mae.toFixed(2) : '–'}</b><small>${s.n ? `${s.exact}/${s.n} exact · ${s.bias > 0 ? 'reads high' : s.bias < 0 ? 'reads low' : 'no lean'} ${Math.abs(s.bias).toFixed(2)}` : 'enter real grades to score'}</small></div>`).join('');
    state.stats = st;
    $('log-json').value = JSON.stringify(L);
    const b = G.CONFIG.bias; $('cal-msg').textContent = `Current calibration: PSA ${fmt(b.PSA)}, BGS ${fmt(b.BGS)}, CGC ${fmt(b.CGC)}. Suggested only after 3+ real grades per company.`;
  }
  const fmt = (v) => (v > 0 ? '+' : '') + v;
  $('log-rows').addEventListener('change', (e) => {
    const id = e.target.dataset.co || e.target.dataset.g; if (!id) return;
    const en = state.log.find((x) => x.id === id); if (!en) return;
    const co = document.querySelector(`[data-co="${id}"]`).value, g = parseFloat(document.querySelector(`[data-g="${id}"]`).value);
    en.actual = co || g ? { co, g: g || null } : null; // keep a half-filled pick so re-rendering doesn't lose it
    store.set('cg-log-v1', state.log); renderStats(); // rows stay as typed; only the scores refresh
  });
  $('apply-cal').addEventListener('click', () => {
    const st = state.stats || []; const b = { ...G.CONFIG.bias }; let n = 0;
    for (const s of st) if (s.n >= 3) { b[s.k] = Math.round((b[s.k] - s.bias) * 2) / 2; n++; }
    if (!n) { $('cal-msg').textContent = 'Need at least 3 real grades for a company before calibrating it.'; return; }
    Object.assign(G.CONFIG.bias, b); store.set('cg-cal-v1', b); renderLog(); run();
  });
  $('clear-cal').addEventListener('click', () => { Object.assign(G.CONFIG.bias, { PSA: 0, BGS: 0, CGC: 0 }); store.set('cg-cal-v1', null); renderLog(); run(); });
  $('copy-log').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('log-json').value); $('cal-msg').textContent = 'Log copied.'; } catch (e) { $('log-json').select(); $('cal-msg').textContent = 'Select the text and copy it manually.'; } });
  $('import-log').addEventListener('click', () => {
    try { const L = JSON.parse($('log-json').value); if (!Array.isArray(L)) throw 0; state.log = L; store.set('cg-log-v1', L); renderLog(); $('cal-msg').textContent = `Imported ${L.length} entries.`; } catch (e) { $('cal-msg').textContent = 'That text is not a saved log.'; }
  });

  /* ---------- start with the example card so the bench is never empty ---------- */
  (async () => {
    syncSeg();
    if (window.CG_SAMPLE) {
      try {
        await setPhoto('front', window.CG_SAMPLE.front, 'Example photo'); await setPhoto('back', window.CG_SAMPLE.back, 'Example photo');
        state.sampleName = 'Example: test card (synthetic)'; run();
      } catch (e) { /* no sample, wait for a photo */ }
    }
  })();
}
