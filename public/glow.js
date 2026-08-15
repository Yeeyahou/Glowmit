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

export function smoothPath(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 0; index < points.length - 1; index += 1) {
    const first = points[index];
    const end = points[index + 1];
    const prev = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 2)];
    ctx.bezierCurveTo(first.x + (end.x - prev.x) / 6, first.y + (end.y - prev.y) / 6,
      end.x - (next.x - first.x) / 6, end.y - (next.y - first.y) / 6, end.x, end.y);
  }
}

function fade(ctx, first, tip, color, start = 0) {
  const gradient = ctx.createLinearGradient(first.x, first.y, tip.x, tip.y);
  gradient.addColorStop(0, color + '00');
  gradient.addColorStop(start || .42, color + (start ? '00' : '24'));
  gradient.addColorStop(1, color);
  return gradient;
}

export function luminousTrail(ctx, path, from, to, options) {
  if (to - from < .3) return;
  const {
    palette, color, strength, thickness, time, phase, motion, head, lightness = 0,
    amplitude = 1, softness = .2, main = false, bloom = 1, tipOpacity = 1, coreColor
  } = options;
  const points = Array.from({ length: 23 }, (_, index) => path(lerp(from, to, index / 22)));
  const first = points[0];
  const tip = points.at(-1);
  const fringe = fade(ctx, first, tip, color);
  const innerColor = coreColor ?? (main ? palette.core : mixColor(palette.core, color, lightness));
  const center = fade(ctx, first, tip, innerColor, main ? .14 : .30);
  smoothPath(ctx, points);
  const spread = 1 + softness * .38;
  paint(ctx, fringe, 70 * thickness * spread, lerp(.028, .022, lightness) * strength);
  paint(ctx, fringe, 38 * thickness * spread, lerp(.07, .047, lightness) * strength);
  paint(ctx, fringe, 17 * thickness * spread, (main ? lerp(.15, .065, lightness) : .15) * strength);
  paint(ctx, fringe, 7.5 * thickness, (main ? .36 : lerp(.36, .44, lightness)) * strength);
  const coreWidth = main ? lerp(4.5, 3.1, lightness) : lerp(2.9, 3.3, lightness);
  paint(ctx, center, coreWidth * thickness, (1 - softness * .77) * strength);

  if (motion && thickness > .65) {
    for (let strand = 0; strand < 2; strand += 1) {
      const phaseOffset = phase + strand * 2.75;
      const rhythm = time * (strand ? 3.55 : 4.85);
      const side = strand ? -1 : 1;
      const ripples = points.map((point, index) => {
        const at = index / 22;
        const next = points[Math.min(index + 1, 22)];
        const previous = points[Math.max(0, index - 1)];
        const magnitude = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
        const dx = (next.x - previous.x) / magnitude;
        const dy = (next.y - previous.y) / magnitude;
        const swell = Math.sin(Math.PI * at) * thickness * amplitude;
        const along = 5 * sway(at * 13 + rhythm + phaseOffset) * swell;
        const across = (side * 6.5 + 6.8 * sway(at * 10 - rhythm + phaseOffset)) * swell;
        return { x: point.x + dx * along - dy * across, y: point.y + dy * along + dx * across };
      });
      smoothPath(ctx, ripples);
      paint(ctx, fringe, (strand ? 6 : 10) * thickness, lerp(.19, .10, lightness) * strength);
      paint(ctx, center, (strand ? .9 : 1.4) * thickness, .29 * strength);
    }
  }

  const tipStrength = strength * tipOpacity;
  if (!head || tipStrength < .003) return;
  const previous = points.at(-2);
  const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
  const radius = (main ? 86 : 74) * thickness * (1 + softness * .52) * bloom;
  aura(ctx, tip.x, tip.y, radius, color, (main ? lerp(.25, .16, lightness) : .25) * tipStrength,
    motion ? time : 0, phase, angle, softness);
  aura(ctx, tip.x, tip.y, radius * .53, innerColor, lerp(.35, .16, lightness) * tipStrength,
    motion ? time * 1.21 : 0, phase + 1.35, angle, softness);
  if (softness < .74) {
    dot(ctx, tip.x, tip.y, (main ? lerp(4.8, 3.5, lightness) : 3.65) * thickness,
      innerColor, (.96 - softness * .82) * tipStrength);
  }
}
