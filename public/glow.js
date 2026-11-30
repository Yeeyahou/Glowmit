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

export function softDot(ctx, x, y, radius, color, opacity) {
  if (opacity <= .003 || radius <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(.28, color + 'f5');
  gradient.addColorStop(.60, color + '81');
  gradient.addColorStop(1, color + '00');
  ctx.globalAlpha = opacity;
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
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
  ctx.globalAlpha = clamp(opacity, 0, 1);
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

function noiseAt(position, seed) {
  const step = Math.floor(position);
  const sample = value => {
    let hash = Math.imul(value ^ seed, 0x45d9f3b);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff;
  };
  return lerp(sample(step), sample(step + 1), smooth(position - step));
}

export function flameState(time, phase) {
  const seed = Math.round(phase * 731) ^ 0x51f73;
  const flutter = noiseAt(time * 12.7 + 3.6, seed);
  const tilt = noiseAt(time * 8.9 + 7.1, seed ^ 0x9f13) * 2 - 1;
  const surge = noiseAt(time * 5.3 + 1.8, seed ^ 0xe537);
  const glint = clamp((noiseAt(time * 10.1 + 3.2, seed ^ 0x8bc7) - .52) / .48, 0, 1) ** 1.6;
  return { energy: .78 + .21 * flutter + .13 * surge, tilt, reach: .76 + .42 * surge + .25 * glint, glint };
}

function flareRay(ctx, angle, back, forward, width, color, opacity) {
  if (opacity < .014) return;
  ctx.save();
  ctx.rotate(angle);
  const fade = ctx.createLinearGradient(-back, 0, forward, 0);
  const center = back / (back + forward);
  fade.addColorStop(0, color + '00');
  fade.addColorStop(center * .72, color + '38');
  fade.addColorStop(center, color);
  fade.addColorStop(1, color + '00');
  ctx.fillStyle = fade;
  ctx.globalAlpha = opacity;
  ctx.beginPath();
  ctx.moveTo(-back, 0);
  ctx.quadraticCurveTo(-width * 2, -width * .44, 0, -width);
  ctx.quadraticCurveTo(width, -width * .16, forward, 0);
  ctx.quadraticCurveTo(width, width * .22, 0, width * .74);
  ctx.quadraticCurveTo(-width * 2, width * .35, -back, 0);
  ctx.fill();
  ctx.restore();
}

export function drawFlame(ctx, x, y, { size, color, core, lightness, opacity, time, phase, heading = 0, softness = .2 }) {
  if (size < .65 || opacity < .007) return;
  const { energy, tilt, reach, glint } = flameState(time, phase);
  const power = opacity * energy;
  const angle = heading + tilt * .19;
  const span = size * reach;
  const haze = lerp(.74, .47, lightness) * power;
  softLobe(ctx, x - size * .7, y,
    span * (5.9 + softness * 5), size * (1.75 + softness * 2.7), 0, color, haze, softness);
  softLobe(ctx, x, y, span * 2.9, size * (1.5 + glint), 0, core, .46 * power, softness);
  if (softness > .72) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  flareRay(ctx, -tilt * .13, span * 7.4, span * .68, size * .26, color, .65 * power);
  flareRay(ctx, 1.04 + tilt * .77, span * (2.3 + glint), span * (1.5 + glint * 2),
    size * .19, core, lerp(.52, .34, lightness) * (.69 + glint * .64) * power);
  flareRay(ctx, -1.02 + tilt * .26, span * 1.6, span * 2.7, size * .12, color, glint * power * .54);
  ctx.restore();

  // Offset the inner glow while keeping all of its lobes horizontal on screen.
  const bend = size * tilt * .24;
  softLobe(ctx, x - size * .33, y + bend, span * (1.55 + glint * .39), size * (.56 + glint * .36),
    0, core, .98 * power, .15);
  softLobe(ctx, x + size * (.14 + glint * .32), y - bend * .9, span * .91, size * (.59 + Math.abs(tilt) * .32),
    0, core, .76 * power, .15);
}

export function paint(ctx, color, width, opacity) {
  if (opacity <= 0.003) return;
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function createBloomBuffer(document) {
  const mask = document.createElement('canvas');
  const blurred = document.createElement('canvas');
  const context = mask.getContext('2d');
  const blur = blurred.getContext('2d');
  blur.filter = 'blur(2px)';
  return {
    begin(width, height) {
      const w = Math.max(1, Math.ceil(width * .42));
      const h = Math.max(1, Math.ceil(height * .42));
      if (mask.width !== w || mask.height !== h) {
        mask.width = blurred.width = w;
        mask.height = blurred.height = h;
        blur.filter = 'blur(2px)';
      }
      context.setTransform(w / width, 0, 0, h / height, 0, 0);
      context.clearRect(0, 0, width, height);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      return context;
    },
    composite(target, width, height) {
      blur.clearRect(0, 0, blurred.width, blurred.height);
      blur.drawImage(mask, 0, 0);
      target.globalAlpha = 1;
      target.globalCompositeOperation = 'destination-over';
      target.drawImage(blurred, 0, 0, width, height);
      target.globalCompositeOperation = 'source-over';
    }
  };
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
    amplitude = 1, softness = .2, main = false, tipOpacity = 1, coreColor, bloomContext,
    tipTime = time, fineFibres = false
  } = options;
  const samples = to - from > 140 ? 22 : 12;
  const points = Array.from({ length: samples + 1 }, (_, index) => path(lerp(from, to, index / samples)));
  const first = points[0];
  const tip = points.at(-1);
  const fringe = fade(ctx, first, tip, color);
  const innerColor = coreColor ?? (main ? palette.core : mixColor(palette.core, color, lightness));
  const center = fade(ctx, first, tip, innerColor, main ? .14 : .30);
  smoothPath(ctx, points);
  const spread = 1 + softness * .38;
  const coreWidth = main ? lerp(4.5, 3.1, lightness) : lerp(2.9, 3.3, lightness);
  let bloomFringe;
  if (bloomContext) {
    smoothPath(bloomContext, points);
    bloomFringe = fade(bloomContext, first, tip, color);
    const bloomCore = fade(bloomContext, first, tip, innerColor, .22);
    paint(bloomContext, bloomFringe, 17 * thickness * spread, .18 * strength);
    paint(bloomContext, bloomFringe, 7 * thickness, .36 * strength);
    paint(bloomContext, bloomCore, coreWidth * thickness * 1.65, .39 * strength);
    paint(ctx, fringe, (coreWidth + 2.4) * thickness, .16 * strength);
    paint(ctx, center, coreWidth * thickness * .8, .54 * strength);
  } else {
    paint(ctx, fringe, 70 * thickness * spread, lerp(.028, .022, lightness) * strength);
    paint(ctx, fringe, 38 * thickness * spread, lerp(.07, .047, lightness) * strength);
    paint(ctx, fringe, 17 * thickness * spread, (main ? lerp(.15, .065, lightness) : .15) * strength);
    paint(ctx, fringe, 7.5 * thickness, (main ? .36 : lerp(.36, .44, lightness)) * strength);
    paint(ctx, center, coreWidth * thickness, (1 - softness * .77) * strength);
  }

  if (motion && thickness > .65) {
    for (let strand = 0; strand < 2; strand += 1) {
      const phaseOffset = phase + strand * 2.75;
      const rhythm = time * (strand ? 4.15 : 5.65);
      const side = strand ? -1 : 1;
      const ripples = points.map((point, index) => {
        const at = index / samples;
        const next = points[Math.min(index + 1, samples)];
        const previous = points[Math.max(0, index - 1)];
        const magnitude = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
        const dx = (next.x - previous.x) / magnitude;
        const dy = (next.y - previous.y) / magnitude;
        const swell = Math.sin(Math.PI * at) * (.49 + .74 * at) * thickness * amplitude;
        const along = 8 * sway(at * 14 + rhythm + phaseOffset) * swell;
        const across = (side * 6.8 + 10.3 * sway(at * 13 - rhythm + phaseOffset)) * swell;
        return { x: point.x + dx * along - dy * across, y: point.y + dy * along + dx * across };
      });
      smoothPath(ctx, ripples);
      if (bloomContext) {
        smoothPath(bloomContext, ripples);
        paint(bloomContext, bloomFringe, (strand ? 7 : 11) * thickness, lerp(.28, .19, lightness) * strength);
      }
      paint(ctx, fringe, (strand ? 2.8 : 4.1) * thickness, lerp(.14, .09, lightness) * strength);
      paint(ctx, center, (strand ? .62 : .94) * thickness, lerp(.24, .29, lightness) * strength);
      // Resolve the moving edge of a replay trail into fine fibres that meet at its tip.
      if (fineFibres && to - from > 65) {
        for (const fraction of [.38, .72]) {
          const fibres = ripples.map((point, index) => ({
            x: lerp(points[index].x, point.x, fraction),
            y: lerp(points[index].y, point.y, fraction)
          }));
          smoothPath(ctx, fibres);
          paint(ctx, fringe, .68 * thickness, lerp(.56, .42, lightness) * strength);
        }
      }
    }
  }

  const tipStrength = strength * tipOpacity;
  if (!head || tipStrength < .003) return;
  const previous = points.at(-2);
  const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
  drawFlame(ctx, tip.x, tip.y, {
    size: (main ? 8.6 : 8.0) * thickness, color, core: innerColor, lightness, opacity: tipStrength,
    time: motion ? tipTime : 0, phase, heading: angle, softness
  });
}
