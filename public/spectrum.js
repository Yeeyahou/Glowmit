import { clamp, drawFlame, lerp, mixColor, smooth, smoothPath } from './glow.js';

// Each section describes the spine, spread and curvature of the same folded sheet.
// Every fold meets on the spine at the two narrow sections.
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
const dark = ['#2862ff', '#087fff', '#00c8fb', '#00dc8f', '#72da2e', '#ffcf36', '#ff8b35', '#ff4654'];
const light = ['#2656bc', '#176cb8', '#007e99', '#078759', '#4f7824', '#9e7905', '#ad4f19', '#ba273f'];
const ribbonDark = ['#b8a0fa', '#deb2eb', '#ffd0a4', '#ffb586', '#91d8ed', '#9ebeff'];
const ribbonLight = ['#8269b7', '#ac75aa', '#bc865a', '#b47850', '#518fa9', '#688fc3'];
const caches = new WeakMap();
const convergences = [.28, .67];
const folds = [
  { count: 77, batches: 15, from: .90, to: 1.65 },
  { count: 39, batches: 8, from: .19, to: .48 },
  { count: 13, batches: 5, from: .28, to: .47 }
];
function fibreStrand(fold, index) {
  return 2 * index / (folds[fold].count - 1) - 1 + .004 * Math.sin(index * 2.13 + fold * 3.31);
}

// Reflective edges follow a subset of the same 129 fibres.
const reflectiveFibres = [[0, 3, .10], [0, 72, .48], [1, 34, .89], [1, 3, .67], [2, 4, .34]]
  .map(([fold, index, phase]) => [fold, fibreStrand(fold, index), phase]);

export function spectrumTint(position, lightness) {
  const sample = clamp(position, 0, 1) * (dark.length - 1);
  const first = Math.min(Math.floor(sample), dark.length - 2);
  const at = palette => mixColor(palette[first], palette[first + 1], sample - first);
  if (lightness === 0) return at(dark);
  if (lightness === 1) return at(light);
  return mixColor(at(dark), at(light), lightness);
}

function ribbonTint(phase, time, lightness) {
  const travel = phase + time / 54 + .025 * Math.sin(phase * 2 * Math.PI - time * .20);
  const sample = (travel - Math.floor(travel)) * ribbonDark.length;
  const index = Math.floor(sample);
  const next = (index + 1) % ribbonDark.length;
  const progress = smooth(sample - index);
  const from = mixColor(ribbonDark[index], ribbonDark[next], progress);
  const to = mixColor(ribbonLight[index], ribbonLight[next], progress);
  return mixColor(from, to, lightness);
}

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

function ribbonAmplitude(width, height) {
  return Math.min(height * .145, width * .24);
}

function appendFibre(path, frames, strand, fold, baseline, amplitude) {
  const y = ({ frame }) => baseline + amplitude * fibreY(frame, strand, fold);
  const points = frames.map(sample => ({ x: sample.x, y: y(sample) }));
  path.moveTo(points[0].x, points[0].y);
  for (let index = 0; index < points.length - 1; index += 1) {
    const first = points[index];
    const end = points[index + 1];
    const prev = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 2)];
    path.bezierCurveTo(first.x + (end.x - prev.x) / 6, first.y + (end.y - prev.y) / 6,
      end.x - (next.x - first.x) / 6, end.y - (next.y - first.y) / 6, end.x, end.y);
  }
}

function buildRibbon(surface, density) {
  const { context, size: { width, height } } = surface;
  const baseline = height * .775;
  const amplitude = ribbonAmplitude(width, height);
  const top = Math.max(0, Math.floor(baseline - 3.5 * amplitude - 28));
  const plate = context.canvas.ownerDocument.createElement('canvas');
  plate.width = Math.ceil(width * density);
  plate.height = Math.ceil((height - top) * density);
  const ctx = plate.getContext('2d');
  ctx.setTransform(density, 0, 0, density, 0, -top * density);
  const frames = [...Array.from({ length: 63 }, (_, i) => -.02 + 1.04 * i / 62), ...convergences]
    .sort((a, b) => a - b)
    .map(x => ({ x: width * x, frame: frameAt(x) }));
  const bands = [];
  const rims = reflectiveFibres.map(([fold, strand, phase]) => {
    const path = new Path2D();
    appendFibre(path, frames, strand, fold, baseline, amplitude);
    return { path, phase };
  });
  folds.forEach(({ count, batches, from, to }, fold) => {
    for (let batch = 0; batch < batches; batch += 1) {
      const first = Math.floor(batch * count / batches);
      const end = Math.floor((batch + 1) * count / batches);
      const t = (first + end - 1) / 2 / (count - 1);
      const path = new Path2D();
      const accents = new Path2D();
      for (let index = first; index < end; index += 1) {
        const strand = fibreStrand(fold, index);
        appendFibre(path, frames, strand, fold, baseline, amplitude);
        if ((index + 2 * fold) % 7 === 0) appendFibre(accents, frames, strand, fold, baseline, amplitude);
      }
      bands.push({ path, accents, phase: lerp(from, to, t), edge: Math.abs(2 * t - 1) ** 3, fold });
    }
  });
  return { plate, ctx, top, bands, rims, width, height, density, clock: -Infinity, lightness: -1 };
}

function shadeRibbon(ribbon, time, lightness) {
  const { ctx, width, height, top, bands, rims } = ribbon;
  const weight = clamp(width / 1400, .68, 1.25);
  ctx.clearRect(0, top, width, height - top);
  for (const { path, phase } of rims) {
    ctx.strokeStyle = ribbonTint(phase, time, lightness);
    ctx.lineWidth = 16 * weight;
    ctx.globalAlpha = lerp(.066, .044, lightness);
    ctx.stroke(path);
    ctx.lineWidth = 4.4 * weight;
    ctx.globalAlpha = lerp(.16, .10, lightness);
    ctx.stroke(path);
  }
  for (const { path, accents, phase, edge, fold } of bands) {
    ctx.strokeStyle = ribbonTint(phase, time, lightness);
    ctx.lineWidth = (fold === 2 ? .83 : 1.10) * weight;
    ctx.globalAlpha = (.26 + edge * .16) * lerp(1, .82, lightness);
    ctx.stroke(path);
    ctx.lineWidth = 1.6 * weight;
    ctx.globalAlpha = .16 * lerp(1, .72, lightness);
    ctx.stroke(accents);
  }
  ribbon.clock = time;
  ribbon.lightness = lightness;
}

function drawRibbon(surface, time, lightness) {
  const { context, size: { width, height } } = surface;
  // Cache the geometry and shade a single bounded surface at a lower rate than the moving highlights.
  const density = Math.min(context.canvas.width / width, 1.25, Math.sqrt(1_800_000 / (width * height)));
  let ribbon = caches.get(surface);
  if (!ribbon || ribbon.width !== width || ribbon.height !== height || ribbon.density !== density) {
    ribbon = buildRibbon(surface, density);
    caches.set(surface, ribbon);
  }
  if (time - ribbon.clock >= 1 / 25 || time < ribbon.clock || Math.abs(lightness - ribbon.lightness) >= .025 ||
      (lightness !== ribbon.lightness && (lightness === 0 || lightness === 1))) {
    shadeRibbon(ribbon, time, lightness);
  }
  context.globalAlpha = 1;
  context.drawImage(ribbon.plate, 0, ribbon.top, width, height - ribbon.top);
}

function wash(ctx, x, y, length, width, angle, tint, opacity) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(length, width);
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  halo.addColorStop(0, tint);
  halo.addColorStop(.18, tint + 'e5');
  halo.addColorStop(.48, tint + '42');
  halo.addColorStop(1, tint + '00');
  ctx.globalAlpha = opacity;
  ctx.fillStyle = halo;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawConvergence(ctx, width, height, position, time, lightness, energy) {
  const amplitude = ribbonAmplitude(width, height);
  const yAt = x => height * .775 + amplitude * frameAt(x)[0];
  const x = width * position;
  const y = yAt(position);
  const angle = Math.atan2(yAt(position + .005) - yAt(position - .005), width * .01);
  const size = clamp(width / 1100, .53, 1.25);
  const length = Math.min(width * .19, 135 * size) * (1 + energy * .32);
  const core = mixColor('#ffffff', '#242424', lightness);
  const cool = ribbonTint(.65, time, lightness);
  const warm = ribbonTint(.32, time, lightness);
  const edge = size * (2.2 + energy * 2.3);
  wash(ctx, x, y - edge, length, (8 + 11 * energy) * size, angle, cool, .32 + energy * .26);
  wash(ctx, x, y + edge, length, (8 + 11 * energy) * size, angle, warm, .29 + energy * .24);
  wash(ctx, x, y, length, (18 + 30 * energy) * size, angle, core, lerp(.33, .21, lightness) + energy * .24);
  wash(ctx, x, y, length * .73, (3.8 + 5.1 * energy) * size, angle, core, .57 + energy * .32);
  if (energy > .025) {
    drawFlame(ctx, x, y, {
      size: (6 + 19 * energy) * size, color: mixColor('#ffffff', '#5b5b5b', lightness), core, lightness,
      opacity: energy * .94, time, phase: position * 29, heading: angle
    });
  }
}

function drawSignal(ctx, width, height, position, strand, fold, color, core, power) {
  const amplitude = ribbonAmplitude(width, height);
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

function reflectPointer(ctx, width, height, pointer, time, lightness) {
  const baseline = height * .775;
  const amplitude = ribbonAmplitude(width, height);
  const radius = clamp(width * .045, 30, 60);
  if (Math.abs(pointer.y - baseline) > amplitude * 2.5 + radius) return;
  const frame = frameAt(pointer.x / width);
  const nearby = [];
  for (const [fold, strand, phase] of reflectiveFibres) {
    const distance = Math.abs(baseline + amplitude * fibreY(frame, strand, fold) - pointer.y);
    if (distance < radius) nearby.push({ fold, strand, phase, strength: (1 - (distance / radius) ** 2) ** 2 });
  }
  if (!nearby.length) return;
  const reach = clamp(width * .096, 68, 140);
  const samples = Array.from({ length: 13 }, (_, i) => {
    const x = pointer.x + reach * (i / 6 - 1);
    return { x, frame: frameAt(x / width) };
  });
  const exposure = 1 / Math.sqrt(Math.max(1, nearby.reduce((sum, fibre) => sum + fibre.strength, 0)));
  for (const { fold, strand, phase, strength } of nearby) {
    const tint = ribbonTint(phase, time, lightness);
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

export function drawSpectrum(surface, time, lightness, motion, pointer) {
  const { context, size: { width, height } } = surface;
  const colourTime = motion ? time : 0;
  drawRibbon(surface, colourTime, lightness);
  if (pointer) reflectPointer(context, width, height, pointer, colourTime, lightness);

  const speed = 75 / Math.max(570, width);
  const heads = motion ? [.04, .64].map(phase => ((time * speed + phase + .12) % 1.3) - .10) : [];
  const core = mixColor('#ffffff', '#333333', lightness);
  const cool = ribbonTint(.65, colourTime, lightness);
  const warm = ribbonTint(.32, colourTime, lightness);
  for (const head of heads) {
    drawSignal(context, width, height, head, fibreStrand(2, 6), 2, cool, core, .76);
    drawSignal(context, width, height, head, fibreStrand(0, 7), 0, cool, core, .69);
    drawSignal(context, width, height, head, fibreStrand(1, 31), 1, warm, core, .66);
  }
  for (const merge of convergences) {
    const energy = heads.reduce((peak, head) => {
      const distance = (head - merge) / speed;
      return Math.max(peak, 1 - smooth(clamp(Math.abs(distance) / (distance < 0 ? .49 : 1.10), 0, 1)));
    }, 0);
    drawConvergence(context, width, height, merge, colourTime, lightness, energy);
  }
  context.globalAlpha = 1;
}
