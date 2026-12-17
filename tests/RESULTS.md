# Test results – synthetic card set (Dec 10 2026 run)

64 photos: 30 centering-sweep cards across 6 eras, 24 defect cards (front + back) across 3 eras,
5 photo-condition cards, 5 hard cases. Every photo has a random background, rotation, 2–6% perspective
tilt, uneven light, blur, sensor noise and JPEG compression. Ground truth = pixels actually drawn.

## Centering by era
| Era (truth) | Auto-detected as | Cards | Mean centering error (pts) | Worst error |
|---|---|---|---|---|
| wotc | yellow | 5 | 0.02 | 0.04 |
| yellow | yellow | 10 | 0.05 | 0.34 |
| silver | silver | 5 | 0.11 | 0.35 |
| japanese | yellow | 5 | 0.14 | 0.44 |
| ecard | yellow | 5 | 0.06 | 0.20 |
| fullart | fullart | 5 | 0.04 | 0.10 |

## Defects
| Defect planted | Card | Found | Corners / Edges / Surface | PSA · BGS · CGC |
|---|---|---|---|---|
| clean | yellow | nothing (correct) | 10 / 10 / 10 | 10 · 9.5 · 10 |
| back whitening light | yellow | back edge whitening 6.5% | 10 / 8.5 / 10 | 8 · 9 · 8.5 |
| back whitening heavy | yellow | back edge whitening 35.1% | 9.5 / 5 / 10 | 6 · 6 · 6 |
| corner whitening | yellow | worst corner 3.56 mm² | 4 / 10 / 10 | 5 · 5 · 5 |
| corner ding | yellow | corner missing/worn 1.07 mm² | 7 / 10 / 10 | 7 · 8 · 7.5 |
| print spots | yellow | 5 spots, 0 lines (4 planted) | 10 / 10 / 8.5 | 8 · 9 · 8.5 |
| scratch border | yellow | 1 scratch, 0 spots | 10 / 10 / 8.5 | 8 · 9 · 8.5 |
| crease | yellow | 1 crease line(s) | 10 / 10 / 4 | 5 · 5 · 5 |
| clean | silver | nothing (correct) | 10 / 10 / 10 | 10 · 9.5 · 10 |
| back whitening light | silver | back edge whitening 5.7% | 10 / 8.5 / 10 | 8 · 9 · 8.5 |
| back whitening heavy | silver | back edge whitening 35.5% | 9 / 5 / 10 | 6 · 6 · 6 |
| corner whitening | silver | worst corner 3.85 mm² | 3 / 10 / 10 | 4 · 4 · 4.5 |
| corner ding | silver | corner missing/worn 1.06 mm² | 7 / 10 / 10 | 7 · 8 · 7.5 |
| print spots | silver | 3 spots, 2 lines (4 planted) | 10 / 10 / 8 | 8 · 9 · 8 |
| scratch border | silver | 1 scratch, 0 spots | 10 / 10 / 8.5 | 8 · 9 · 8.5 |
| crease | silver | 1 crease line(s) | 10 / 10 / 4 | 5 · 5 · 5 |
| clean | wotc | nothing (correct) | 10 / 10 / 10 | 10 · 9.5 · 10 |
| back whitening light | wotc | back edge whitening 4.9% | 10 / 8.5 / 10 | 8 · 9 · 8.5 |
| back whitening heavy | wotc | back edge whitening 33.5% | 8.5 / 5 / 10 | 5 · 6 · 5.5 |
| corner whitening | wotc | worst corner 4.06 mm² | 3 / 10 / 10 | 4 · 4 · 4.5 |
| corner ding | wotc | corner missing/worn 1.04 mm² | 7 / 10 / 10 | 7 · 8 · 7.5 |
| print spots | wotc | 1 spots, 2 lines (4 planted) | 10 / 10 / 8 | 8 · 9 · 8 |
| scratch border | wotc | 1 scratch, 0 spots | 10 / 10 / 8.5 | 8 · 9 · 8.5 |
| crease | wotc | 1 crease line(s) | 10 / 10 / 4 | 5 · 5 · 5 |

## Hard photo conditions
| Hard case | Centering error L/R, T/B | Confidence | What the tool said |
|---|---|---|---|
| diamond cut | -0.00, -0.01 | High | Front: print is tilted on the card (~2.22 mm across its length — "diamond cut"). Graders judge the worst point, so this uses the worst reading. |
| lens barrel | -0.32, -1.51 | Low | Card edges look curved by ~0.28 mm (wide-angle lens distortion or a bent card). Step back and use 2× zoom; corner checks are unreliable on this photo. / Worst c |
| glare | +0.01, +0.04 | Medium | — |
| grey background | +0.03, +0.05 | High | — |
| small Japanese | +0.21, +0.32 | Medium | Card is only 501 px wide in the photo. Get closer: at least 900 px wide gives about ±1 point centering accuracy. |
