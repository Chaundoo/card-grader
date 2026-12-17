# Chaundoo Card Grader

A phone-friendly web app that pre-grades a raw Pokémon card from two photos (front + back):

- **Centering** – finds the card, flattens the photo, measures all four borders front and back
  (49 measurements per side), and reports ratios at the middle *and* the worst point (diamond cuts).
- **Corners** – whitening and missing material per corner, in mm².
- **Edges** – whitening along each edge (the back's blue border shows it best).
- **Surface** – print spots, scratches and creases in the flat-colour borders; glare and blur checks.
- **Grades** – projected **PSA, Beckett (with subgrades / Black Label check) and CGC** grades with the
  reason for each ("centering caps PSA at 9", "edge whitening limits it to 8"), plus a confidence level.
- **Fix it by hand** – drag any border line or corner; hand-placed corners snap to the real card edge,
  so slabs work too (drag the dots onto the card inside the slab).
- **Log & calibrate** – save results, run blind tests on slabs (save the prediction, *then* read the
  label and enter the real grade), see how far off each company's estimate is, and apply a calibration.

Everything runs in the browser. No server, no API keys, photos never leave the phone.

## Put it on GitHub Pages (same way as card-scan)

1. Create a new public repo, e.g. `Chaundoo/card-grader`.
2. Unzip `card-grader.zip`, then on the repo page choose **Add file → Upload files** and drag in
   `index.html`, the `css` folder and the `js` folder (the `tests` folder is optional).
3. **Settings → Pages → Deploy from a branch → main / root → Save.**
4. After a minute it's live at `https://chaundoo.github.io/card-grader/`.

`js/sample.js` holds the example photos the page opens with. Delete it (and its `<script>` line in
`index.html`) if you'd rather the page start empty.
`dist/card-grader.html` is the same app as one single file, if you'd rather drop it into card-scan
as a page (e.g. `card-scan/grader.html`).

## How to test it

1. Open the page: the example card loads already graded (front 55/45, light back whitening → PSA 8).
2. Tap **Front photo**, take a photo of a raw card on your rig (dark plate, out of the sleeve, 2× zoom).
3. Check the red lines sit on the border/frame edges. If one doesn't, drag it; the grade updates.
4. Add the back photo. Compare against your own eye.
5. Blind test: photograph one of your slabs (e.g. the PSA 5 Umbreon or PSA 10 Dialga) with the label
   covered, Fix corners onto the card, Save as **Blind test**, then uncover and enter the real grade.
   After 3+ slabs per company, press **Apply suggested calibration**.

## Files

| File | What it does |
|---|---|
| `index.html` | Page layout |
| `css/styles.css` | Look (light + dark mode) |
| `js/standards.js` | PSA / BGS / CGC centering tables + era presets (edit here if a company changes its rules) |
| `js/grader-core.js` | All the image analysis and grade logic (pure JavaScript, also runs in Node) |
| `js/app.js` | Buttons, dragging, drawing, log & calibration |
| `js/sample.js` | Example photos (optional) |
| `tests/make_cards.py` | Generates 59 synthetic card photos with known borders and defects |
| `tests/make_hard.py`, `tests/slab_test.py` | Harder cases: diamond cut, lens distortion, glare, grey background, tiny Japanese card, slab |
| `tests/run_tests.js` | Runs the grader on every test photo and scores it (`node tests/run_tests.js tests/cards`) |
| `tests/RESULTS.md` | Latest test scores |

Run the tests: `pip install pillow numpy scipy`, `npm i pngjs`, then
`python3 tests/make_cards.py tests/cards && node tests/run_tests.js tests/cards`.

## Tuning

All thresholds that turn measurements into subgrades are in `CONFIG` at the top of
`js/grader-core.js` (`cornerSteps`, `edgeSteps`, `spotSteps`, `scratchSteps`, `creaseGrade`,
`phoneTolerance`). They were set on synthetic cards and are the part most likely to need moving once
real slabs are logged. The calibration button only shifts each company's overall grade; if the log
shows one category is consistently off (say, corners), move that table instead.

## Limits (honest list)

- Grades are estimates. Corners/edges/surface limits have not yet been checked against real slabs.
- Surface is only inspected automatically in the flat-colour borders. Scratches or dents inside the
  artwork, holo scratches and indentations need an angled-light look by eye.
- Japanese vs English yellow borders can't be told apart automatically; pick Japanese in the era menu.
- Full-art / borderless cards: centering uses the frame lines the tool finds; check and drag them.
- Very small photos (< 600 px across the card), wide-angle lens bending, glare and sleeves all lower
  accuracy; the page says so when it sees them.
