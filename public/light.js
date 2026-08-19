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

function edgePosition(edge, x) {
  return clamp((x - edge.from.x) / (edge.to.x - edge.from.x), 0, 1);
}

function edgeY(edge, x) {
  return lerp(entryY(edge.from), entryY(edge.to), smooth(edgePosition(edge, x)));
}

function edgePath(ctx, edge, from, to, map) {
  const first = map(from, edgeY(edge, from));
  const end = map(to, edgeY(edge, to));
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (edge.from.lane === edge.to.lane) {
    ctx.lineTo(end.x, end.y);
  } else {
    const a = edgePosition(edge, from);
    const b = edgePosition(edge, to);
    const rise = map(to, entryY(edge.to)).y - map(to, entryY(edge.from)).y;
    const reach = (b - a) * 2 * rise;
    const dx = (end.x - first.x) / 3;
    // Exact sub-curve for the revealed portion of the connection.
    ctx.bezierCurveTo(first.x + dx, first.y + reach * a * (1 - a),
      end.x - dx, end.y - reach * b * (1 - b), end.x, end.y);
  }
  return { first, end };
}

export function framingScale(graph, selection, pose, width, height) {
  const base = clamp(width / 700 + .97, 1.68, 2.38);
  if (!width || !height) return base;
  const window = Math.max(95, width * .59 / base);
  const preview = clamp(width * .11 / base, 30, 89);
  const left = Math.max(selection.first.x, pose.x - window);
  const right = Math.min(selection.last.x, pose.x + preview);
  const lanes = new Map();
  let spread = 0;
  const weight = (x, y) => {
    if (Math.abs(y) < .01) return;
    const reach = x <= pose.x ? window : preview;
    const influence = smooth(clamp(1 - Math.abs(pose.x - x) / reach, 0, 1));
    const level = y / laneSpacing;
    const lane = Math.sign(level) * Math.max(1, Math.round(Math.abs(level)));
    const presence = Math.min(1, Math.abs(level)) * influence;
    lanes.set(lane, Math.max(lanes.get(lane) || 0, presence));
    spread = Math.max(spread, Math.abs(y) * influence);
  };
  for (const edge of visibleEdges(graph.edges, left, right, [], 500)) {
    if (edge.main) continue;
    const start = Math.max(left, edge.from.x);
    const end = Math.min(right, edge.to.x);
    if (start > end) continue;
    for (let step = 0; step <= 6; step += 1) {
      const x = lerp(start, end, step / 6);
      weight(x, edgeY(edge, x));
    }
    if (pose.x > start && pose.x < end) weight(pose.x, edgeY(edge, pose.x));
  }
  let index = lowerBound(graph.nodes, left, 'x');
  for (; index < graph.nodes.length && graph.nodes[index].x <= right; index += 1) {
    const node = graph.nodes[index];
    weight(node.x, entryY(node));
  }
  const density = [...lanes.values()].reduce((sum, presence) => sum + presence, 0);
  const room = Math.max(28, height * .5 - (height < 450 ? 91 : 113));
  const fit = spread > 0 ? room / (spread * verticalRatio) : base;
  return clamp(Math.min(fit, base / (1 + density * .27)), .11, base);
}

function activeFocus(graph, pose, selection) {
  if (!pose.entry.parents) return entryY(pose.entry);
  const next = graph.entries[pose.entry.index + 1];
  const active = visibleEdges(graph.edges, pose.x, pose.x, [], 260).filter(edge => edge.to.x >= selection.first.x);
  const incoming = next?.parents && active.find(edge => edge.to === next && edge.from === pose.entry);
  const outgoing = active.find(edge => edge.from === pose.entry && edge.main) ??
    active.find(edge => edge.from === pose.entry && edge.primaryWeight && edge.to.primaryName === pose.entry.primaryName) ??
    active.find(edge => edge.from === pose.entry && edge.to.lane === pose.entry.lane) ??
    active.find(edge => edge.to === pose.entry);
  return incoming || outgoing ? edgeY(incoming ?? outgoing, pose.x) : entryY(pose.entry);
}

export function drawTimeline(surface, progress, { lightness, motion, time }) {
  const { context: ctx, size: { width: w, height: h } } = surface;
  if (!w || !h) return;
  const palette = paletteFor(lightness);
  const y = h - 2;
  const x = lerp(6, w - 6, progress);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  line(ctx, 0, y, w, y);
  paint(ctx, palette.main, 1, .22);

  line(ctx, 0, y, x, y);
  paint(ctx, palette.main, 30, lerp(.047, .025, lightness));
  paint(ctx, palette.main, 12, lerp(.10, .074, lightness));
  paint(ctx, palette.core, 2.2, .82);
  const path = at => ({ x: at, y });
  luminousTrail(ctx, path, Math.max(0, x - 155), x, {
    palette, color: ink(palette, 0), lightness, motion, time, phase: .4,
    main: true, strength: .65, thickness: .69, amplitude: .44, head: false
  });
  aura(ctx, x, y - .9, 37, ink(palette, 1), .25, motion ? time : 0, 2);
  aura(ctx, x, y - .9, 17, palette.core, .72, motion ? time : 0, 1);
  dot(ctx, x, y - 1.6, 3.2, palette.core, 1);
  ctx.globalAlpha = 1;
}
