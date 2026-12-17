// Runs the grader on every synthetic photo and compares against truth.json.
// Usage: node run_tests.js CARD_DIR [filterPrefix]
const fs = require('fs'), path = require('path');
const { PNG } = require('pngjs');
const G = require('../js/grader-core.js');

const dir = process.argv[2], filt = process.argv[3] || '';
const truth = JSON.parse(fs.readFileSync(path.join(dir, 'truth.json')));
const load = (f) => { const p = PNG.sync.read(fs.readFileSync(f)); return { width: p.width, height: p.height, data: p.data }; };

const rows = [];
for (const t of truth) {
  if (!t.id.startsWith(filt)) continue;
  const fp = path.join(dir, t.id + '_front.png'), bp = path.join(dir, t.id + '_back.png');
  const t0 = Date.now();
  const res = G.analyze(load(fp), fs.existsSync(bp) ? load(bp) : null, { era: 'auto' });
  const ms = Date.now() - t0;
  if (!res.ok) { rows.push({ id: t.id, error: res.errors.join('; ') }); continue; }
  const f = res.front, c = f.borders.centering;
  const row = {
    id: t.id, era: t.era, eraGuess: f.borders.era, defect: t.defect, ms,
    lrTrue: t.front.lr, lrMeas: c.lr ? c.lr.center : null, tbTrue: t.front.tb, tbMeas: c.tb ? c.tb.center : null,
    mmMeas: c.lr && c.tb ? [c.lr.mmA, c.lr.mmB, c.tb.mmA, c.tb.mmB].map((v) => +v.toFixed(2)) : null, mmTrue: t.front.mm.map((v) => +v.toFixed(2)),
    sidesOk: ['left', 'right', 'top', 'bottom'].map((s) => (f.borders.sides[s].ok ? '✓' : '✗')).join(''),
    subs: res.report.subs, psa: res.report.companies.PSA.grade, bgs: res.report.companies.BGS.grade, cgc: res.report.companies.CGC.grade,
    conf: res.report.confidence.level, reasons: res.report.reasons, warnings: [...f.borders.warnings, ...(f.card.warnings || [])],
    edgesF: +f.edges.worst.toFixed(3), cornersF: +f.corners.worst.toFixed(2), spotsF: f.surface.spots.length, scrF: f.surface.scratches.length, creaseF: f.surface.creases.length,
  };
  if (res.back) {
    const b = res.back, bc = b.borders.centering;
    Object.assign(row, { blrTrue: t.back.lr, blrMeas: bc.lr ? bc.lr.center : null, btbTrue: t.back.tb, btbMeas: bc.tb ? bc.tb.center : null,
      edgesB: +b.edges.worst.toFixed(3), cornersB: +b.corners.worst.toFixed(2), spotsB: b.surface.spots.length, scrB: b.surface.scratches.length, creaseB: b.surface.creases.length });
  }
  rows.push(row);
  const e = (a, b) => (a == null ? 'FAIL' : (a - b).toFixed(2).padStart(6));
  console.log(`${t.id.padEnd(34)} era ${String(row.eraGuess).padEnd(8)} sides ${row.sidesOk} LR ${row.lrTrue.toFixed(1)}→${row.lrMeas ? row.lrMeas.toFixed(1) : '--'} (${e(row.lrMeas, row.lrTrue)}) TB ${row.tbTrue.toFixed(1)}→${row.tbMeas ? row.tbMeas.toFixed(1) : '--'} (${e(row.tbMeas, row.tbTrue)})` +
    (res.back ? ` | back LR err ${e(row.blrMeas, row.blrTrue)} TB err ${e(row.btbMeas, row.btbTrue)}` : '') +
    ` | C${row.subs.corners} E${row.subs.edges} S${row.subs.surface} → PSA ${row.psa} BGS ${row.bgs} CGC ${row.cgc} [${row.conf}] ${ms}ms` +
    ` | f:e${row.edgesF} c${row.cornersF} sp${row.spotsF} sc${row.scrF} cr${row.creaseF}` + (res.back ? ` b:e${row.edgesB} c${row.cornersB} sp${row.spotsB} sc${row.scrB} cr${row.creaseB}` : ''));
}
const errs = rows.filter((r) => r.lrMeas != null && r.era !== 'fullart').flatMap((r) => [Math.abs(r.lrMeas - r.lrTrue), Math.abs(r.tbMeas - r.tbTrue)].filter((v) => !isNaN(v)));
if (errs.length) {
  errs.sort((a, b) => a - b);
  console.log(`\nFront centering (bordered eras): n=${errs.length} mean abs err ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(2)} pts, median ${errs[errs.length >> 1].toFixed(2)}, 90th pct ${errs[Math.floor(errs.length * 0.9)].toFixed(2)}, max ${errs[errs.length - 1].toFixed(2)}`);
}
fs.writeFileSync(path.join(dir, '..', `results${filt ? '_' + filt : ''}.json`), JSON.stringify(rows, null, 1));
