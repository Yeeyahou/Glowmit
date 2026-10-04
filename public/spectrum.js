import { clamp, lerp, mixColor, smoothPath } from './glow.js';

// Each section describes the spine, spread and curvature of the same folded sheet.
// A narrow section gathers the coloured fibres into a single pearlescent caustic.
const sections = [
  //    x, spine, spread,   bow, lower fold
  [-.10, -.99,  1.40,  .41, -.58],
  [ .08, -.59,   .69,  .23, -.29],
  [ .28,  .17,      0,    0,    0],
  [ .48,  .38,  -.56, -.62,  .43],
  [ .67, -.03,      0,    0,    0],
  [ .82, -.65,   .61,  .33,  .29],
  [1.10, -.96,  1.43,  .80, 1.28]
];
const dark = [
  ['#9470f5', '#8291ff', '#dad6ff', '#aa9bff', '#9675ef'],
  ['#5662bc', '#628cde', '#b2ccff', '#9198ff', '#8981c7'],
  ['#5aa2c7', '#75cee8', '#cbf6fb', '#9ad6ed', '#759ed5'],
  ['#a36caa', '#e7b5d0', '#f4dfed', '#ed9aab', '#c67caa'],
  ['#b07578', '#fad0a4', '#fff0d4', '#ffc28e', '#dc9f8a']
];
const light = [
  ['#7465ac', '#5375aa', '#615c8e', '#7165a3', '#8174ac'],
  ['#7784b5', '#4884aa', '#426f91', '#6891ac', '#8a81ad'],
  ['#5399a9', '#3e91a4', '#306b87', '#667fa1', '#668b9e'],
  ['#976799', '#b96e98', '#8b546f', '#b96a83', '#b17ca0'],
  ['#b69278', '#b18850', '#82683e', '#b98e58', '#bda586']
];
const caches = new WeakMap();
// Fold, fibre, centre of the standing reflection, half-width, colour ramp.
const reflectiveFibres = [[0, -.91, .17, .19, 0], [0, .90, .43, .22, 2],
  [1, .78, .72, .18, 4], [1, -.85, .92, .12, 3], [0, -.31, .84, .15, 0]];

function frameAt(x) {
  let index = 1;
  while (index < sections.length - 1 && sections[index][0] < x) index += 1;
  const left = sections[index - 1];
  const right = sections[index];
  const before = sections[Math.max(0, index - 2)];
  const after = sections[Math.min(sections.length - 1, index + 1)];
  const span = right[0] - left[0];
  const t = clamp((x - left[0]) / span, 0, 1);
  const a = (1 - t) * (1 - t);
  const b = t * t;
  return left.slice(1).map((value, field) => {
    const i = field + 1;
    const inSlope = (right[i] - before[i]) / (right[0] - before[0]);
    const outSlope = (after[i] - value) / (after[0] - left[0]);
    return a * (1 + 2 * t) * value + b * (3 - 2 * t) * right[i] +
      span * (a * t * inSlope - b * (1 - t) * outSlope);
  });
}

function fibreY(frame, strand, fold) {
  const [spine, spread, bow, lower] = frame;
  const arch = 1 - strand * strand;
  if (fold === 0) return spine + spread * strand + bow * arch;
  if (fold === 1) return spine + lower * (.32 + .68 * strand) - bow * arch * .48;
  return spine + spread * (.09 * strand) + lower * (.07 * arch);
}

function gradient(ctx, width, colors) {
  const result = ctx.createLinearGradient(0, 0, width, 0);
  colors.forEach((color, index) => result.addColorStop([0, .23, .56, .78, 1][index], color));
  return result;
}
