const mm = 1 / 25.4;

// Portrait dimensions in inches. The keys are the option names of the geometry package.
export const papers = [
  { key: 'letterpaper', label: 'Letter', width: 8.5, height: 11 },
  { key: 'a4paper', label: 'A4', width: 210 * mm, height: 297 * mm },
  { key: 'legalpaper', label: 'Legal', width: 8.5, height: 14 },
  { key: 'executivepaper', label: 'Executive', width: 7.25, height: 10.5 },
  { key: 'a3paper', label: 'A3', width: 297 * mm, height: 420 * mm },
  { key: 'a5paper', label: 'A5', width: 148 * mm, height: 210 * mm },
  { key: 'b5paper', label: 'B5', width: 176 * mm, height: 250 * mm },
];

export const marginPresets = [
  { key: 'normal', label: 'Normal', left: 1, right: 1, top: 1, bottom: 1 },
  { key: 'narrow', label: 'Narrow', left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 },
  { key: 'moderate', label: 'Moderate', left: 0.75, right: 0.75, top: 1, bottom: 1 },
  { key: 'wide', label: 'Wide', left: 2, right: 2, top: 1, bottom: 1 },
];

export const lineSpacings = [1, 1.15, 1.5, 2, 2.5, 3];

export const sameMargins = (a, b) => ['left', 'right', 'top', 'bottom'].every(side => Math.abs(a[side] - b[side]) < 0.005);
