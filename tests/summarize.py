import json
R=json.load(open('results.json')); H=json.load(open('results_D_.json'))
def era_tab():
    out=["| Era (truth) | Auto-detected as | Cards | Mean centering error (pts) | Worst error |","|---|---|---|---|---|"]
    eras={}
    for r in R:
        if not r['id'].startswith('A_') and not r['id'].startswith('C_'): continue
        e=eras.setdefault(r['era'],{'g':set(),'err':[]}); e['g'].add(r['eraGuess'])
        e['err']+= [abs(r['lrMeas']-r['lrTrue']), abs(r['tbMeas']-r['tbTrue'])]
    for k,v in eras.items(): out.append(f"| {k} | {', '.join(sorted(v['g']))} | {len(v['err'])//2} | {sum(v['err'])/len(v['err']):.2f} | {max(v['err']):.2f} |")
    return '\n'.join(out)
def defect_tab():
    out=["| Defect planted | Card | Found | Corners / Edges / Surface | PSA · BGS · CGC |","|---|---|---|---|---|"]
    for r in R:
        if not r['id'].startswith('B_'): continue
        d=r['defect']
        found={'clean':'nothing (correct)' if not r['reasons'] else 'FALSE ALARM: '+'; '.join(r['reasons']),
               'back_whitening_light':f"back edge whitening {r['edgesB']*100:.1f}%",'back_whitening_heavy':f"back edge whitening {r['edgesB']*100:.1f}%",
               'corner_whitening':f"worst corner {r['cornersB']} mm²",'corner_ding':f"corner missing/worn {r['cornersF']} mm²",
               'print_spots':f"{r['spotsF']} spots, {r['scrF']} lines (4 planted)",'scratch_border':f"{r['scrF']} scratch, {r['spotsF']} spots",'crease':f"{r['creaseF']} crease line(s)"}[d]
        s=r['subs']; out.append(f"| {d.replace('_',' ')} | {r['era']} | {found} | {s['corners']} / {s['edges']} / {s['surface']} | {r['psa']} · {r['bgs']} · {r['cgc']} |")
    return '\n'.join(out)
def hard_tab():
    out=["| Hard case | Centering error L/R, T/B | Confidence | What the tool said |","|---|---|---|---|"]
    notes={'D_diamond_cut':'diamond cut','D_lens_barrel':'lens barrel','D_glare':'glare','D_lowcontrast_bg':'grey background','D_japanese_small':'small Japanese'}
    for r in H:
        w=' / '.join((r['warnings']+r['reasons'])[:2]) or '—'
        out.append(f"| {notes[r['id']]} | {r['lrMeas']-r['lrTrue']:+.2f}, {r['tbMeas']-r['tbTrue']:+.2f} | {r['conf']} | {w[:160]} |")
    return '\n'.join(out)
open('RESULTS.md','w').write(f"""# Test results – synthetic card set (Dec 10 2026 run)

64 photos: 30 centering-sweep cards across 6 eras, 24 defect cards (front + back) across 3 eras,
5 photo-condition cards, 5 hard cases. Every photo has a random background, rotation, 2–6% perspective
tilt, uneven light, blur, sensor noise and JPEG compression. Ground truth = pixels actually drawn.

## Centering by era
{era_tab()}

## Defects
{defect_tab()}

## Hard photo conditions
{hard_tab()}
""")
print(open('RESULTS.md').read())
