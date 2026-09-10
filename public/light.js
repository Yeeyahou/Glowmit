import { lowerBound, replaySpeed, visibleEdges } from './graph.js';
import { aura, clamp, createBloomBuffer, dot, drawFlame, ink, lerp, luminousTrail, mixColor, paint, paletteFor, smooth, smoothPath, softDot } from './glow.js';
import { ambientBranchOffset, ambientFlightAt, ambientGroups, planAmbientFlight } from './ambient-motion.js';

const laneSpacing = 75;
const verticalRatio = .72;
const entryY = item => (item.lane ?? item.node?.lane ?? -0.66) * laneSpacing;
const ambientSeed = Math.floor(Math.random() * 4294967296);
const primaryCore = mixColor('#ffffff', '#ffd34d', .10);
const warmCore = mixColor('#ffffff', '#ffd34d', .10);
const mainCore = lightness => mixColor(warmCore, '#302d35', lightness);
const primaryFringe = (palette, lightness) => mixColor('#f2e8c5', palette.main, lightness);
const dustPerBand = 42;
const dust = Array.from({ length: dustPerBand * 2 }, (_, index) => {
  const seed = offset => {
    const value = Math.sin((index + 1) * 47.29 + offset * 113.81) * 43758.5453;
    return value - Math.floor(value);
  };
  return { x: seed(0), y: seed(1), depth: seed(2), phase: seed(3) * Math.PI * 2, pace: seed(4) };
});

export function canvasSurface(canvas, redraw, { bloom = false, maxDensity = 2 } = {}) {
  const context = canvas.getContext('2d');
  const size = { width: 0, height: 0 };
  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, maxDensity);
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
  return { context, size, resize, bloom: bloom ? createBloomBuffer(canvas.ownerDocument) : undefined };
}

export function drawDust(surface, time, lightness, bottom) {
  const { context: ctx, size: { width, height } } = surface;
  if (!width || !height) return;
  const color = mainCore(lightness);
  const count = clamp(Math.round(width / 34), 10, dustPerBand);
  const offset = bottom ? dustPerBand : 0;
  const span = width + 12;
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < count; i += 1) {
    const grain = dust[offset + i];
    const drift = time * (2.4 + 6 * grain.pace) * (bottom ? -1 : 1);
    const position = grain.x * span + drift;
    const pass = Math.floor(position / span);
    const x = position - pass * span - 6;
    const y = height * (.14 + grain.y * .72) + 4 * Math.sin(time * (.17 + grain.pace * .24) + grain.phase);
    // Only choose a new size when the grain wraps outside the viewport.
    const seed = Math.sin(grain.phase * 71.37 + pass * 17.19) * 43758.5453;
    const chance = seed - Math.floor(seed);
    const scale = 1 + 2 * clamp((chance - .77) / .22, 0, 1) ** 3;
    const radius = (.55 + .48 * grain.depth) * scale;
    const flicker = .84 + .16 * Math.sin(time * .64 + grain.phase);
    const opacity = (.22 + .28 * grain.depth) * lerp(1, .79, lightness) * flicker * lerp(1, .58, (scale - 1) / 2);
    dot(ctx, x, y, radius, color, opacity);
  }
  ctx.globalAlpha = 1;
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

export function replayTrail(graph, edge, from, to, map) {
  const edges = [edge];
  let first = edge;
  while (first.from.x > from) {
    // A new branch starts at its fork; every other tail continues through its first parents.
    if (first.from.split && first.from.lane !== first.to.lane && first.to.type !== 'merge') break;
    const parent = graph.firstParentEdges.get(first.from.id);
    if (!parent) break;
    edges.push(parent);
    first = parent;
  }
  const start = Math.max(from, first.from.x);
  let index = edges.length - 1;
  return {
    start,
    path(x) {
      while (index > 0 && x > edges[index].to.x) index -= 1;
      while (index < edges.length - 1 && x < edges[index].from.x) index += 1;
      const at = clamp(x, start, to);
      return map(at, edgeY(edges[index], at));
    }
  };
}

function edgePath(ctx, edge, from, to, map, bloom) {
  const first = map(from, edgeY(edge, from));
  const end = map(to, edgeY(edge, to));
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  bloom?.beginPath();
  bloom?.moveTo(first.x, first.y);
  if (edge.from.lane === edge.to.lane) {
    ctx.lineTo(end.x, end.y);
    bloom?.lineTo(end.x, end.y);
  } else {
    const a = edgePosition(edge, from);
    const b = edgePosition(edge, to);
    const rise = map(to, entryY(edge.to)).y - map(to, entryY(edge.from)).y;
    const reach = (b - a) * 2 * rise;
    const dx = (end.x - first.x) / 3;
    // Exact sub-curve for the revealed portion of the connection.
    ctx.bezierCurveTo(first.x + dx, first.y + reach * a * (1 - a),
      end.x - dx, end.y - reach * b * (1 - b), end.x, end.y);
    bloom?.bezierCurveTo(first.x + dx, first.y + reach * a * (1 - a),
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

function edgeSpark(ctx, edge, from, to, map, color, core, strength) {
  if (to - from < .5 || strength < .01) return;
  const { first, end } = edgePath(ctx, edge, from, to, map);
  const fade = ctx.createLinearGradient(first.x, first.y, end.x, end.y);
  fade.addColorStop(0, color + '00');
  fade.addColorStop(.55, color + '8c');
  fade.addColorStop(1, core);
  paint(ctx, fade, 10, .26 * strength);
  paint(ctx, fade, 3.1, .88 * strength);
  softDot(ctx, end.x, end.y, 15, color, .49 * strength);
  softDot(ctx, end.x, end.y, 5, core, .94 * strength);
}

function mergeFlash(ctx, x, y, age, incoming, style) {
  const { palette, warmFringe, primaryCore, pathScale, lightness, motion, time } = style;
  const phase = clamp(age / (motion ? 1.08 : .5), 0, 1);
  const energy = (1 - phase) ** 1.65;
  const radius = (motion ? 174 : 98) * pathScale;
  const color = incoming.find(edge => !edge.primaryWeight)?.color;
  const tint = color === undefined ? warmFringe : ink(palette, color);
  if (motion) {
    for (const [i, edge] of incoming.slice(0, 3).entries()) {
      const hue = edge.primaryWeight ? warmFringe : ink(palette, edge.color);
      const offset = Math.sign(edge.from.lane - edge.to.lane) * 15 * pathScale;
      aura(ctx, x - 12 * pathScale, y + offset, radius * .68, hue, .44 * energy, time, 2 + i * 2.35);
    }
    const expansion = smooth(clamp(phase * 1.5, 0, 1));
    const wave = (1 - phase) ** 2 * smooth(clamp(phase / .08, 0, 1));
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1.52, .64);
    ctx.beginPath();
    ctx.arc(0, 0, (16 + 108 * expansion) * pathScale, 0, Math.PI * 2);
    paint(ctx, tint, 7 * pathScale, .12 * wave);
    paint(ctx, primaryCore, 1.35 * pathScale, .5 * wave);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(2.65, .28);
    softDot(ctx, 0, 0, 60 * pathScale, primaryCore, .63 * energy);
    ctx.restore();
  }
  aura(ctx, x, y, radius, tint, energy * lerp(.61, .45, lightness), motion ? time : 0, 5);
  softDot(ctx, x, y, (33 + 17 * phase) * pathScale, primaryCore, .72 * energy);
  softDot(ctx, x, y, 12 * pathScale, primaryCore, energy);
}

function drawJunctions(ctx, graph, selection, cutoff, map, frame, style) {
  const { scale, motion, palette, warmFringe, primaryCore, pathScale } = style;
  const before = motion ? .26 : 0;
  const unitsPerSecond = replaySpeed / scale;
  const start = Math.max(selection.first.x, cutoff - 1.08 * unitsPerSecond);
  const end = Math.min(selection.last.x, cutoff + before * unitsPerSecond);
  const first = lowerBound(graph.entries, start, 'x');
  for (let index = first; index < graph.entries.length; index += 1) {
    const entry = graph.entries[index];
    if (entry.x > end) break;
    const merge = entry.type === 'merge' || entry.type === 'pr-merge';
    const age = (cutoff - entry.x) / unitsPerSecond;
    const { x, y } = map(entry.x, entryY(entry));
    if (x < -210 || x > frame.width + 210 || y < -210 || y > frame.height + 210) continue;
    if (entry.type === 'pr-merge' && entry.node?.type === 'merge' &&
        Math.abs(entry.node.time - entry.time) < 300_000 && entry.node.index >= selection.start) continue;
    const junction = graph.junctions.get(entry.id);
    if (merge && age < 0 && junction) {
      const charge = smooth(clamp(1 + age / before, 0, 1));
      for (const edge of junction.incoming.slice(0, 3)) {
        const from = Math.max(edge.from.x, selection.first.x, cutoff - 92 / scale);
        const color = edge.primaryWeight ? warmFringe : ink(palette, edge.color);
        edgeSpark(ctx, edge, from, cutoff, map, color, primaryCore, .89 * charge);
      }
    } else if (merge && age >= 0) {
      mergeFlash(ctx, x, y, age, junction?.incoming ?? [], style);
    }
    if (motion && entry.split && age >= 0 && age < .58 && junction) {
      const phase = age / .58;
      const strength = (1 - phase ** 2) * smooth(clamp((age + .018) / .10, 0, 1));
      softDot(ctx, x, y, 21 * pathScale, primaryCore, .44 * strength);
      const branches = junction.outgoing.filter(edge => edge.to.lane !== entry.lane).slice(0, 3);
      for (const edge of branches) {
        const color = edge.primaryWeight ? warmFringe : ink(palette, edge.color);
        const tip = Math.min(edge.to.x, selection.last.x, cutoff + 46 / scale, entry.x + (20 + 155 * phase) / scale);
        edgeSpark(ctx, edge, entry.x, tip, map, color, color, strength);
      }
    } else if (!merge && !entry.parents && age >= 0 && age < .28) {
      const color = ink(palette, entry.node?.color ?? 1);
      softDot(ctx, x, y, 24 * pathScale, color, .53 * (1 - age / .28));
      dot(ctx, x, y, 3.4 * pathScale, mixColor(palette.core, color, style.lightness), .81);
    }
  }
}

export function drawTimeline(surface, progress, { lightness, motion, time, reveal = 0, pointerX }) {
  const { context: ctx, size: { width: w, height: h } } = surface;
  if (!w || !h) return;
  const palette = paletteFor(lightness);
  const color = primaryFringe(palette, lightness);
  const core = mainCore(lightness);
  const baseline = h - 2.4;
  const y = baseline - 15 * reveal;
  const x = lerp(6, w - 6, progress);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  line(ctx, 0, baseline, w, baseline);
  paint(ctx, palette.main, .8, lerp(.22, .105, reveal));
  if (reveal > .01) {
    line(ctx, 6, y, w - 6, y);
    paint(ctx, color, 15, .07 * reveal);
    paint(ctx, core, 1, .24 * reveal);
  }

  line(ctx, 3, y, x, y);
  paint(ctx, color, lerp(14, 24, reveal), lerp(.065, .10, reveal));
  paint(ctx, color, lerp(4.2, 7.1, reveal), lerp(.20, .32, reveal));
  paint(ctx, core, lerp(1.5, 2.1, reveal), .79);
  luminousTrail(ctx, at => ({ x: at, y }), Math.max(1, x - lerp(120, 235, reveal)), x, {
    palette, color, coreColor: core, lightness, motion, time, phase: .4,
    main: true, strength: lerp(.31, .59, reveal), thickness: lerp(.46, .73, reveal), amplitude: .59, head: false
  });
  if (pointerX !== undefined && reveal > .02 && Math.abs(x - pointerX) > 19) {
    const at = clamp(pointerX, 6, w - 6);
    const reflection = ctx.createLinearGradient(at - 35, y, at + 35, y);
    reflection.addColorStop(0, color + '00');
    reflection.addColorStop(.5, core);
    reflection.addColorStop(1, color + '00');
    line(ctx, at - 35, y, at + 35, y);
    paint(ctx, reflection, 3, .42 * reveal);
  }
  drawFlame(ctx, x, y, { size: lerp(3.5, 6.6, reveal), color, core, lightness,
    opacity: lerp(.81, 1, reveal), time: motion ? time : 0, phase: 1.47 });
  ctx.globalAlpha = 1;
}

export function drawReplay(surface, graph, selection, pose, view, options) {
  const { context: ctx, size: { width: w, height: h } } = surface;
  const { progress, lightness = 0, motion, selected } = options;
  if (!w || !h) return null;
  const palette = paletteFor(lightness);
  const warmFringe = primaryFringe(palette, lightness);
  const scale = view.scale;
  const cursorY = activeFocus(graph, pose, selection);
  const screenTarget = Math.min(w * .63, (pose.x - selection.first.x) * scale + w * .15);
  const anchorX = view.follow ? pose.x - screenTarget / scale : view.left;
  const verticalScale = scale * verticalRatio;
  const map = (x, y) => ({ x: (x - anchorX) * scale, y: y * verticalScale + h / 2 });
  const left = anchorX - 165 / scale;
  const right = anchorX + (w + 165) / scale;
  const cutoff = pose.x;
  const start = selection.first.x;
  const stop = selection.last.x;
  const time = selection.seconds * progress;
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const heads = [];
  const visible = visibleEdges(graph.edges, Math.max(start, left), Math.min(cutoff, right));
  const pathScale = clamp(Math.sqrt(scale / 1.65), .36, 1.27);
  for (const edge of visible) {
    const from = Math.max(edge.from.x, left, start);
    const to = Math.min(edge.to.x, right, cutoff, stop);
    if (to <= from) continue;
    const { first, end } = edgePath(ctx, edge, from, to, map);
    if (Math.max(first.y, end.y) < -100 || Math.min(first.y, end.y) > h + 100) continue;
    const primary = edge.primaryWeight > 0;
    const color = primary ? warmFringe : ink(palette, edge.color);
    const coreColor = primary ? primaryCore : mixColor(palette.core, color, lightness);
    const weight = primary ? edge.primaryWeight / 6 : 1;
    if (scale > .34) {
      paint(ctx, color, (primary ? 42 * weight : 27) * pathScale, primary ? .031 : lerp(.031, .021, lightness));
      paint(ctx, color, (primary ? 22 * weight : 15) * pathScale, lerp(.068, .065, lightness));
    }
    paint(ctx, color, (primary ? 10.4 * weight : 4.5) * pathScale, primary ? lerp(.36, .53, lightness) : .39);
    const lineWidth = primary ? edge.primaryWeight : 1.8;
    const coreStrength = primary ? lerp(.86, .82, lightness) : lerp(.63, .76, lightness);
    paint(ctx, coreColor, lineWidth * pathScale, coreStrength);
    if (scale > .65 && end.x - first.x > 14) {
      const pools = ctx.createLinearGradient(first.x, first.y, end.x, end.y);
      pools.addColorStop(0, color + '0a');
      pools.addColorStop(.32, color + '89');
      pools.addColorStop(.74, color + '17');
      pools.addColorStop(1, color + '3a');
      paint(ctx, pools, (primary ? 18 * weight : 11) * pathScale, lerp(.27, .135, lightness));
    }

    if (edge.from.x < start && from === start) {
      line(ctx, first.x - 19, first.y, first.x - 12, first.y);
      paint(ctx, color, 1.45, .41);
      line(ctx, first.x - 8, first.y, first.x - 2, first.y);
      paint(ctx, color, 1.45, .59);
    }
    if (to === cutoff && edge.to.x >= cutoff && cutoff >= left && cutoff <= right && scale > .22 &&
        end.y >= -94 && end.y <= h + 94) {
      heads.push({ edge, from, to, color });
    }
  }

  for (const { edge, from, to, color } of heads) {
    const sinceSplit = clamp((cutoff - edge.from.x) / 75, 0, 1);
    const untilMerge = edge.to.type === 'merge' ? clamp((edge.to.x - cutoff) / 96, 0, 1) : 1;
    const amplitude = .19 + .81 * Math.min(sinceSplit, untilMerge);
    const primary = edge.primaryWeight > 0;
    const trailFrom = Math.max(from, to - (primary ? 285 : 215) / scale);
    const path = x => map(x / scale, edgeY(edge, x / scale));
    luminousTrail(ctx, path, trailFrom * scale, to * scale, {
      palette, color, lightness, motion, strength: .95,
      thickness: pathScale * (primary ? edge.primaryWeight * .255 : .94), main: primary,
      time, phase: edge.phase, amplitude, head: true, coreColor: primary ? primaryCore : undefined
    });
  }

  const hit = [];
  let index = lowerBound(graph.nodes, Math.max(start, left), 'x');
  for (; index < graph.nodes.length; index += 1) {
    const node = graph.nodes[index];
    if (node.x > Math.min(right, cutoff + .01)) break;
    const { x, y } = map(node.x, entryY(node));
    if (y < -16 || y > h + 16) continue;
    const active = node === pose.entry || node === selected;
    const color = node.primaryWeight ? warmFringe : ink(palette, node.color);
    const radius = (node.type === 'merge' ? 3.85 : node.split ? 3.25 : 2.45) * pathScale;
    dot(ctx, x, y, radius + (active ? 1.35 : .5), color, .83);
    const core = node.primaryWeight ? primaryCore : mixColor(palette.core, color, lightness);
    dot(ctx, x, y, radius * .68 + (active ? 1 : 0), core, .94);
    if (active || node.split || node.type === 'merge') {
      aura(ctx, x, y, (active ? 41 : 19) * pathScale, color,
        active ? lerp(.43, .29, lightness) : .24, active && motion ? time : 0, node.index * .8);
    }
    hit.push({ x, y, entry: node });
  }

  for (let index = Math.max(selection.start, pose.entry.index - 12); index <= pose.entry.index; index += 1) {
    const entry = graph.entries[index];
    const age = (pose.clock - entry.clock) * selection.seconds / (selection.units || 1);
    const merge = entry.type === 'merge' || entry.type === 'pr-merge';
    const paired = entry.type === 'pr-merge' && entry.node?.type === 'merge' &&
      Math.abs(entry.node.time - entry.time) < 300_000 && entry.node.index >= selection.start;
    const short = merge ? .68 : .28;
    if (age < -.001 || age > short || paired) continue;
    const { x, y } = map(entry.x, entryY(entry));
    if (x < -160 || x > w + 160 || y < -160 || y > h + 160) continue;
    const energy = clamp(1 - age / short, 0, 1);
    if (merge) {
      aura(ctx, x, y, (105 + 36 * (1 - energy)) * pathScale, palette.main,
        energy * lerp(.64, .39, lightness), motion ? time : 0, 5);
      aura(ctx, x, y, 49 * pathScale, palette.core, energy * .69, motion ? time : 0, 3.2);
      dot(ctx, x, y, 6.4 * pathScale * Math.sqrt(energy), palette.core, energy);
    } else if (!entry.parents) {
      const color = ink(palette, entry.node?.color ?? 1);
      aura(ctx, x, y, 41 * pathScale, color, .41 * energy, motion ? time : 0, entry.index);
      dot(ctx, x, y, 3.4 * pathScale, mixColor(palette.core, color, lightness), .81);
    }
  }

  const center = map(cutoff, cursorY);
  if (!heads.length && pose.entry.parents) {
    const weight = pose.entry.primaryWeight;
    const color = weight ? warmFringe : ink(palette, pose.entry.color);
    aura(ctx, center.x, center.y, 87 * pathScale, color, lerp(.46, .27, lightness), motion ? time : 0, .5);
    dot(ctx, center.x, center.y, (weight ? weight * 1.08 : 4.25) * pathScale,
      weight ? primaryCore : mixColor(palette.core, color, lightness), 1);
  }
  ctx.globalAlpha = 1;
  return { center, anchorX, scale, hit, map: entry => map(entry.x, entryY(entry)) };
}
