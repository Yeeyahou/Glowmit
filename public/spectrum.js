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

function renderRibbon(canvas, width, height, density, theme) {
  const amplitude = Math.min(height * .145, width * .24);
  const baseline = height * .775;
  const top = Math.max(0, Math.floor(baseline - 3.5 * amplitude - 40));
  canvas.width = Math.ceil(width * density);
  canvas.height = Math.ceil((height - top) * density);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(density, 0, 0, density, 0, -top * density);
  const frames = Array.from({ length: 63 }, (_, i) => {
    const x = -.02 + 1.04 * i / 62;
    return { x: width * x, frame: frameAt(x) };
  });
  const path = (strand, fold) => {
    smoothPath(ctx, frames.map(({ x, frame }) => ({ x, y: baseline + amplitude * fibreY(frame, strand, fold) })));
  };
  const ramps = (theme ? light : dark).map(colors => gradient(ctx, width, colors));
  const size = clamp(width / 1400, .68, 1.3);
  function stroke(width, opacity, ramp) {
    ctx.lineWidth = width * size;
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = ramps[ramp];
    ctx.stroke();
  }

  // This broad radiance is rasterized once per viewport beneath the fine strands.
  ctx.filter = 'blur(' + Math.round(12 * size * density) + 'px)';
  for (const [fold, strand, color] of [[0, -.82, 0], [0, .72, 2], [1, .65, 3], [2, 0, 4]]) {
    path(strand, fold);
    stroke(29, theme ? .13 : .24, color);
    stroke(68, theme ? .045 : .075, color);
  }
  ctx.filter = 'none';
  // The thickness of a translucent fold shows through when projected strands overlap.
  for (const [fold, lo, hi, hue] of [[0, -.99, -.25, 0], [0, -.24, .72, 1],
    [0, .73, 1, 2], [1, -.8, .41, 3], [1, .42, 1, 4]]) {
    const face = frames.map(({ x, frame }) => ({ x, y: baseline + amplitude * fibreY(frame, lo, fold) }));
    for (const { x, frame } of frames.toReversed()) face.push({ x, y: baseline + amplitude * fibreY(frame, hi, fold) });
    ctx.beginPath();
    ctx.moveTo(face[0].x, face[0].y);
    for (const point of face.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.closePath();
    ctx.globalAlpha = theme ? .055 : .081;
    ctx.fillStyle = ramps[hue];
    ctx.fill();
  }
  for (const [fold, count] of [[0, 77], [1, 39], [2, 13]]) {
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const variation = Math.sin(i * 2.13 + fold * 3.31);
      const strand = 2 * t - 1 + .004 * variation;
      path(strand, fold);
      const ramp = fold === 2 ? 4 : fold === 1 ? (t > .65 ? 4 : 3) : (t < .33 ? 0 : t < .7 ? 1 : 2);
      const opacity = .30 + .12 * variation + .16 * Math.abs(strand) ** 3;
      stroke(1.05 + variation * .29, opacity * (theme ? .76 : 1), ramp);
      if (i % 12 === 0) stroke(2.1, theme ? .11 : .16, ramp);
    }
  }
  // Specular bands give the folds a changing depth along their length.
  for (const [fold, strand, x, halo, color] of reflectiveFibres) {
    const shine = ctx.createLinearGradient((x - halo) * width, 0, (x + halo) * width, 0);
    const tint = (theme ? light : dark)[color][2];
    shine.addColorStop(0, tint + '00');
    shine.addColorStop(.5, tint);
    shine.addColorStop(1, tint + '00');
    for (const offset of [-.032, 0, .029]) {
      path(strand + offset, fold);
      for (const [weight, alpha] of [[10, .046], [3, .16], [.95, .68]]) {
        ctx.lineWidth = weight * size;
        ctx.globalAlpha = alpha * (theme ? .65 : 1);
        ctx.strokeStyle = shine;
        ctx.stroke();
      }
    }
  }
  for (const [t, color] of [[.28, 2], [.67, 4]]) {
    const y = baseline + amplitude * fibreY(frameAt(t), 0, 2);
    const tint = (theme ? light : dark)[color][2];
    ctx.save();
    ctx.translate(t * width, y);
    ctx.rotate(t < .4 ? .09 : -.19);
    ctx.scale(Math.min(137 * size, width * .15), 17 * size);
    const caustic = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    caustic.addColorStop(0, tint);
    caustic.addColorStop(.19, tint + '9c');
    caustic.addColorStop(.48, tint + '31');
    caustic.addColorStop(1, tint + '00');
    ctx.globalAlpha = theme ? .24 : .60;
    ctx.fillStyle = caustic;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  return top;
}

function drawPlate(surface, theme, opacity) {
  if (!opacity) return;
  const { context: ctx, size: { width, height } } = surface;
  const density = Math.min(ctx.canvas.width / width, 1.6, Math.sqrt(4_000_000 / (width * height)));
  let cache = caches.get(surface);
  if (!cache || cache.width !== width || cache.height !== height || cache.density !== density) {
    cache = { width, height, density, plates: [] };
    caches.set(surface, cache);
  }
  let plate = cache.plates[theme];
  if (!plate) {
    const canvas = ctx.canvas.ownerDocument.createElement('canvas');
    plate = { canvas, top: renderRibbon(canvas, width, height, density, theme) };
    cache.plates[theme] = plate;
  }
  ctx.globalAlpha = opacity;
  ctx.drawImage(plate.canvas, 0, plate.top, width, height - plate.top);
}

function drawSignal(ctx, width, height, position, strand, fold, color, core, power) {
  const amplitude = Math.min(height * .145, width * .24);
  const at = x => height * .775 + amplitude * fibreY(frameAt(x), strand, fold);
  const tail = Math.min(153 / width, .19);
  const end = Math.min(1.005, position);
  const start = Math.max(-.005, position - tail);
  if (end <= start) return;
  const gradient = ctx.createLinearGradient(width * (position - tail), 0, width * position, 0);
  gradient.addColorStop(0, color + '00');
  gradient.addColorStop(.66, color + '5f');
  gradient.addColorStop(1, core);
  const points = Array.from({ length: 9 }, (_, index) => {
    const x = lerp(start, end, index / 8);
    return { x: x * width, y: at(x) };
  });
  smoothPath(ctx, points);
  ctx.strokeStyle = gradient;
  for (const [strokeWidth, opacity] of [[6, .10], [2.5, .26], [1, .90]]) {
    ctx.lineWidth = strokeWidth;
    ctx.globalAlpha = opacity * power;
    ctx.stroke();
  }
  if (position < -.01 || position > 1.01) return;
  const x = position * width;
  const y = at(position);
  const radius = 15 * power;
  const glint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glint.addColorStop(0, core);
  glint.addColorStop(.12, color + 'd1');
  glint.addColorStop(.32, color + '47');
  glint.addColorStop(1, color + '00');
  ctx.fillStyle = glint;
  ctx.globalAlpha = power;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function reflectPointer(ctx, width, height, pointer, lightness) {
  const baseline = height * .775;
  const amplitude = Math.min(height * .145, width * .24);
  const radius = clamp(width * .045, 30, 60);
  if (Math.abs(pointer.y - baseline) > amplitude * 2.5 + radius) return;
  const frame = frameAt(pointer.x / width);
  const nearby = [];
  for (const [fold, strand, , , hue] of reflectiveFibres) {
    const distance = Math.abs(baseline + amplitude * fibreY(frame, strand, fold) - pointer.y);
    if (distance < radius) nearby.push({ fold, strand, hue, strength: (1 - (distance / radius) ** 2) ** 2 });
  }
  if (!nearby.length) return;
  const reach = clamp(width * .096, 68, 140);
  const samples = Array.from({ length: 13 }, (_, i) => {
    const x = pointer.x + reach * (i / 6 - 1);
    return { x, frame: frameAt(x / width) };
  });
  const exposure = 1 / Math.sqrt(Math.max(1, nearby.reduce((sum, fibre) => sum + fibre.strength, 0)));
  for (const { fold, strand, hue, strength } of nearby) {
    const tint = mixColor(dark[hue][2], light[hue][2], lightness);
    const shine = ctx.createLinearGradient(pointer.x - reach, 0, pointer.x + reach, 0);
    shine.addColorStop(0, tint + '00');
    shine.addColorStop(.27, tint + '32');
    shine.addColorStop(.50, tint);
    shine.addColorStop(.73, tint + '32');
    shine.addColorStop(1, tint + '00');
    smoothPath(ctx, samples.map(({ x, frame }) => ({ x, y: baseline + amplitude * fibreY(frame, strand, fold) })));
    ctx.strokeStyle = shine;
    for (const [strokeWidth, alpha] of [[7, .16], [2.4, .39], [1.1, .93]]) {
      ctx.lineWidth = strokeWidth;
      ctx.globalAlpha = alpha * strength * exposure;
      ctx.stroke();
    }
  }
}

export function drawSpectrum(surface, time, lightness, pointer) {
  drawPlate(surface, 0, 1 - lightness);
  drawPlate(surface, 1, lightness);
  const { context, size: { width, height } } = surface;
  if (pointer) reflectPointer(context, width, height, pointer, lightness);
  const core = mixColor('#fff4e6', '#393646', lightness);
  const pulseColor = mixColor('#a9bcff', '#417f9b', lightness);
  const warm = mixColor('#f6c8ba', '#a76a83', lightness);
  const speed = 64 / Math.max(750, width);
  for (const phase of [0, .65]) {
    const head = ((time * speed + .12 + phase) % 1.3) - .10;
    drawSignal(context, width, height, head, 0, 2, warm, core, .97);
    // The dispersed signal travels along the sheet and recoheres at its narrow sections.
    drawSignal(context, width, height, head, -.81, 0, pulseColor, core, .81);
    drawSignal(context, width, height, head, .62, 1, warm, core, .66);
  }
  context.globalAlpha = 1;
}
