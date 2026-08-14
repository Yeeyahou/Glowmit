const tau = Math.PI * 2;

const dark = {
  main: '#eff1fa', core: '#fbfcff',
  branches: ['#71b9ee', '#ad8edc', '#ee7791', '#72bf95', '#7b98ef', '#f4a78a', '#c2d98c', '#a09bf1']
};
const light = {
  main: '#787380', core: '#504b57',
  branches: ['#078fa8', '#b13d89', '#af851e', '#746b7b', '#279baa', '#bb4682', '#bb952d', '#807685']
};

export const ink = (palette, color) => color < 0 ? palette.main : palette.branches[color % palette.branches.length];
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = t => t * t * (3 - 2 * t);

export function mixColor(from, to, amount) {
  if (amount <= 0) return from;
  if (amount >= 1) return to;
  const a = Number.parseInt(from.slice(1), 16);
  const b = Number.parseInt(to.slice(1), 16);
  const channel = shift => Math.round(lerp((a >>> shift) & 255, (b >>> shift) & 255, amount));
  const value = (channel(16) << 16) | (channel(8) << 8) | channel(0);
  return '#' + value.toString(16).padStart(6, '0');
}

let lastLightness;
let lastPalette;
export function paletteFor(amount) {
  if (amount <= 0) return dark;
  if (amount >= 1) return light;
  if (amount === lastLightness) return lastPalette;
  lastLightness = amount;
  lastPalette = {
    main: mixColor(dark.main, light.main, amount),
    core: mixColor(dark.core, light.core, amount),
    branches: dark.branches.map((color, index) => mixColor(color, light.branches[index], amount))
  };
  return lastPalette;
}

function sway(phase) {
  return Math.sin(phase) * .76 + Math.sin(phase * .48 + .9) * .24;
}

export function dot(ctx, x, y, radius, color, opacity) {
  if (opacity <= 0 || radius <= 0) return;
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
  ctx.fill();
}

function softLobe(ctx, x, y, rx, ry, angle, color, opacity, softness) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(-.16, .09, 0, 0, 0, 1);
  gradient.addColorStop(0, color + (softness > .7 ? '9f' : 'e6'));
  gradient.addColorStop(.34, color + '64');
  gradient.addColorStop(.68, color + '18');
  gradient.addColorStop(1, color + '00');
  ctx.globalAlpha = opacity;
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// Unequal, overlapping lobes move around a fixed tip. Their silhouette changes without moving the graph.
export function aura(ctx, x, y, radius, color, opacity, time, phase, heading = 0, softness = .4) {
  if (radius < 1 || opacity < .004) return;
  const ct = Math.cos(heading);
  const st = Math.sin(heading);
  for (let layer = 0; layer < 3; layer += 1) {
    const clock = time * (1.37 + layer * .63) + phase + layer * 2.39;
    const along = radius * ((layer - 1) * .21 + sway(clock * 1.39) * .22);
    const across = radius * sway(clock * .98 + 1.1) * (.17 + layer * .035);
    softLobe(ctx, x + ct * along - st * across, y + st * along + ct * across,
      radius * (1.06 + .24 * sway(clock + .37)), radius * (.40 + .15 * sway(clock * 1.31 + 2)),
      heading + (layer - 1) * .78 + .54 * sway(clock * .72),
      color, opacity * (layer === 1 ? .90 : .51), softness);
  }
}

export function paint(ctx, color, width, opacity) {
  if (opacity <= 0.003) return;
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}
