import { lowerBound, visibleEdges } from './graph.js';
import { aura, clamp, dot, ink, lerp, luminousTrail, mixColor, paint, paletteFor, smooth, smoothPath } from './glow.js';
import { ambientBranchOffset, ambientFlightAt, ambientGroups, planAmbientFlight } from './ambient-motion.js';

const laneSpacing = 75;
const verticalRatio = .72;
const entryY = item => (item.lane ?? item.node?.lane ?? -0.66) * laneSpacing;
const ambientSeed = Math.floor(Math.random() * 4294967296);
const primaryCore = mixColor('#ffffff', '#ffd34d', .10);
const primaryFringe = (palette, lightness) => mixColor('#f2e8c5', palette.main, lightness);

export function canvasSurface(canvas, redraw) {
  const context = canvas.getContext('2d');
  const size = { width: 0, height: 0 };
  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    context.setTransform(density, 0, 0, density, 0, 0);
    size.width = width;
    size.height = height;
    redraw?.();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return { context, size, resize };
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
}

function ambientTrace(ctx, path, from, to, color, strength) {
  if (to <= from) return;
  const points = Array.from({ length: 21 }, (_, index) => path(lerp(from, to, index / 20)));
  const first = points[0];
  const last = points.at(-1);
  const fade = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
  fade.addColorStop(0, color + '00');
  fade.addColorStop(.25, color + '26');
  fade.addColorStop(.65, color + 'aa');
  fade.addColorStop(1, color);
  smoothPath(ctx, points);
  paint(ctx, fade, 9, .11 * strength);
  paint(ctx, fade, 2.3, .24 * strength);
}

const onScreen = (travel, margin) => travel.head > -margin && travel.trace < 1 + margin;

function paintAmbientFlight(ctx, plan, travel, slot, w, h, time, palette, lightness, motion) {
  const { lane, tilt, depth, phase } = plan.group;
  const { main, branches } = travel;
  const shade = lerp(1, .56, lightness);
  const depthOffset = slot ? (lane > .78 ? -.048 : .043) : 0;
  const y = fraction => h * (lane + depthOffset + tilt * (fraction - .5) + .016 * Math.sin(fraction * 6 + phase * 8));
  const path = x => ({ x, y: y(x / w) });
  const nearInput = 1 - .62 * Math.exp(-((main.head - .51) ** 2 * 18 + (y(main.head) / h - .48) ** 2 * 29));
  const strength = (.22 + .58 * depth) * nearInput * (slot ? .84 : 1);
  const options = {
    palette, color: palette.main, main: true, phase: phase * 12 + slot * 5.4, time, strength,
    thickness: .29 + depth * 1.27, softness: 1 - depth * .91,
    motion: motion && depth > .42, head: true, lightness, amplitude: .77
  };
  if (onScreen(main, plan.haloMargin)) {
    ambientTrace(ctx, path, main.trace * w, main.head * w, palette.main, strength * depth * shade);
    luminousTrail(ctx, path, main.tail * w, main.head * w, {
      ...options, strength: strength * shade, thickness: options.thickness * lerp(1, .87, lightness)
    });
  }

  branches.forEach((travel, index) => {
    const { color: hue, fork, head, tail, trace, merge, joined } = travel;
    if (head <= fork || trace >= head || !onScreen(travel, plan.haloMargin)) return;
    const offset = travel.side * travel.height * Math.min(h * (.06 + depth * .047), w * .23);
    const branch = x => {
      const fraction = x / w;
      return { x, y: y(fraction) + offset * ambientBranchOffset(travel, fraction) };
    };
    // A branch emerges from its parent's current tip, gaining light as it separates.
    const birth = smooth(clamp((head - fork) / Math.max(.10, 85 / w), 0, 1));
    const color = ink(palette, hue);
    const age = joined ? main.head - merge : 0;
    const remaining = 1 - smooth(clamp(age / (plan.branchTail + plan.fade), 0, 1));
    const branchStrength = strength * birth * remaining * (index ? lerp(.54, .9, lightness) : lerp(.73, 1.07, lightness));
    const tipOpacity = merge === null ? 1 : smooth(clamp((merge - head) / .065, 0, 1));
    ambientTrace(ctx, branch, trace * w, head * w, color, branchStrength * depth);
    luminousTrail(ctx, branch, tail * w, head * w, {
      ...options, color, main: false, strength: branchStrength, thickness: options.thickness * .73,
      phase: options.phase + index * 3.1, tipOpacity, head: !joined
    });
    if (joined && age < .10) {
      const pulse = Math.sin(Math.PI * age / .10) ** 2;
      aura(ctx, merge * w, y(merge), 58 * options.thickness, color,
        strength * pulse * .37, motion ? time : 0, options.phase + index * 1.7);
    }
  });
}

export function drawAmbient(surface, time, lightness, motion) {
  const { context: ctx, size: { width: w, height: h } } = surface;
  if (!w || !h) return;
  const palette = paletteFor(lightness);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const group of ambientGroups) {
    const plan = planAmbientFlight(group, w, ambientSeed);
    for (let slot = 0; slot < plan.copies; slot += 1) {
      paintAmbientFlight(ctx, plan, ambientFlightAt(plan, time, slot), slot, w, h, time, palette, lightness, motion);
    }
  }
  ctx.globalAlpha = 1;
}
