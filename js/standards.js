/* Grading company standards + era presets for Chaundoo Card Grader.
 * Centering numbers come from each company's published scale (checked Dec 2026):
 *   PSA  – psacard.com/resources/cardgradingstandards
 *   BGS  – beckett.com/grading/scale
 *   CGC  – cgccards.com/card-grading/grading-scale
 * "front"/"back" = the WORSE side's share allowed, e.g. 60 means 60/40 or better.
 */
(function (root) {
  const STANDARDS = {
    PSA: {
      name: 'PSA',
      halfGrades: false,
      // PSA 10 says "approx. 55/45 to 60/40" front. We use 60 as the hard cap and warn above 55.
      centering: [
        { grade: 10, front: 60, back: 75, label: 'GEM-MT 10' },
        { grade: 9, front: 65, back: 90, label: 'MINT 9' },
        { grade: 8, front: 70, back: 90, label: 'NM-MT 8' },
        { grade: 7, front: 75, back: 90, label: 'NM 7' },
        { grade: 6, front: 80, back: 90, label: 'EX-MT 6' },
        { grade: 5, front: 85, back: 90, label: 'EX 5' },
        { grade: 4, front: 85, back: 90, label: 'VG-EX 4' },
        { grade: 3, front: 90, back: 90, label: 'VG 3' },
        { grade: 2, front: 90, back: 90, label: 'GOOD 2' },
        { grade: 1, front: 100, back: 100, label: 'PR 1' },
      ],
      safeTen: 55,
    },
    BGS: {
      name: 'Beckett (BGS)',
      halfGrades: true,
      centering: [
        { grade: 10, front: 50.9, back: 60, label: 'Pristine 10' }, // 50/50 all sides (we allow rounding to 51)
        { grade: 9.5, front: 55, back: 60, label: 'Gem Mint 9.5' }, // 50/50 one way, 55/45 the other
        { grade: 9, front: 55, back: 70, label: 'Mint 9' },
        { grade: 8.5, front: 60, back: 80, label: 'NM-MT+ 8.5' },
        { grade: 8, front: 65, back: 90, label: 'NM-MT 8' },
        { grade: 7.5, front: 70, back: 95, label: 'NM+ 7.5' },
        { grade: 7, front: 75, back: 95, label: 'NM 7' },
        { grade: 6, front: 80, back: 100, label: 'EX-MT 6' },
        { grade: 5, front: 85, back: 100, label: 'EX 5' },
        { grade: 4, front: 90, back: 100, label: 'VG-EX 4' },
        { grade: 3, front: 100, back: 100, label: 'VG 3' },
      ],
    },
    CGC: {
      name: 'CGC',
      halfGrades: true,
      centering: [
        { grade: 10.5, front: 50.9, back: 55, label: 'Pristine 10' },
        { grade: 10, front: 55, back: 75, label: 'Gem Mint 10' },
        { grade: 9.5, front: 57.5, back: 80, label: 'Mint+ 9.5' }, // not published; between 10 and 9
        { grade: 9, front: 60, back: 90, label: 'Mint 9' },
        { grade: 8.5, front: 62.5, back: 90, label: 'NM/Mint+ 8.5' },
        { grade: 8, front: 65, back: 90, label: 'NM/Mint 8' },
        { grade: 7.5, front: 65, back: 90, label: 'NM+ 7.5' },
        { grade: 7, front: 70, back: 90, label: 'Near Mint 7' },
        { grade: 6, front: 75, back: 95, label: 'Ex/NM 6' },
        { grade: 5, front: 85, back: 100, label: 'Excellent 5' },
        { grade: 4, front: 90, back: 100, label: 'VG/Ex 4' },
        { grade: 3, front: 100, back: 100, label: 'Very Good 3' },
      ],
    },
  };

  /* Era presets. Border widths are fractions of card width (63 mm).
   * colorThr: minimum colour jump (0–441 RGB distance) that counts as "left the border".
   * skip: walk positions to ignore (fractions along the side) where printed text sits in the border. */
  const ERAS = {
    auto: { label: 'Auto-detect', colorThr: 34 },
    wotc: {
      label: 'WotC vintage 1999–2003 (yellow border)', colorThr: 40,
      expect: { min: 0.025, max: 0.075 },
      notes: 'Measure yellow border to the coloured art/name frame. 1st-ed stamps and set symbols sit in the art box, not the border.',
    },
    ecard: {
      label: 'e-Card 2002–2003 (Expedition/Aquapolis/Skyridge)', colorThr: 40,
      expect: { min: 0.02, max: 0.08 },
      notes: 'The e-Reader dot strip makes one side look deeper. Check the inner lines by eye and drag if needed.',
    },
    yellow: {
      label: 'Yellow border 2003–2019 (EX → Sun & Moon)', colorThr: 38,
      expect: { min: 0.02, max: 0.07 },
      skipBottom: [[0.0, 0.45]], // illustrator / copyright text lives low-left on many of these
      notes: 'Bottom border carries illustrator + copyright text; the tool ignores those walks.',
    },
    silver: {
      label: 'Silver/grey border 2020+ (Sword & Shield, Scarlet & Violet)', colorThr: 30,
      expect: { min: 0.018, max: 0.065 },
      skipBottom: [[0.0, 0.55], [0.8, 1.0]],
      notes: 'Silver borders are low-contrast and print small text in the bottom border; bottom reading is the least reliable.',
    },
    japanese: {
      label: 'Japanese (any era)', colorThr: 34,
      expect: { min: 0.015, max: 0.07 },
      skipBottom: [[0.0, 0.5]],
      notes: 'Japanese borders are often thinner, so one pixel moves the ratio more. Use the highest-resolution photo you can.',
    },
    fullart: {
      label: 'Full art / borderless / alt art', colorThr: 30,
      expect: { min: 0.008, max: 0.06 }, noBorder: true,
      notes: 'No printed border: graders judge the art/frame lines. Auto lines are a guess — drag the four inner lines onto the frame you want measured.',
    },
  };

  const CARD_ASPECT = 63 / 88; // width / height of a standard Pokémon card

  const api = { STANDARDS, ERAS, CARD_ASPECT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CGStandards = api;
})(typeof self !== 'undefined' ? self : globalThis);
