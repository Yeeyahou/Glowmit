import { clamp, smooth } from './glow.js';

const firstFork = -.12;
const slowest = .79;

export const ambientGroups = [
  { lane: .20, tilt: -.14, depth: 1, phase: .70, split: .16, colors: [0, 2] },
  { lane: .11, tilt: .09, depth: .54, phase: .51, split: .25, colors: [3, 0] },
  { lane: .29, tilt: -.04, depth: .39, phase: .68, split: .39, colors: [5, 3] },
  { lane: .07, tilt: -.04, depth: .29, phase: .92, split: .51, colors: [1, 6] },
  { lane: .80, tilt: .07, depth: .92, phase: .89, split: .18, colors: [4, 1] },
  { lane: .66, tilt: -.04, depth: .53, phase: .71, split: .31, colors: [2, 5] },
  { lane: .38, tilt: .09, depth: .26, phase: .36, split: -.07, colors: [5, 7] },
  { lane: .945, tilt: -.07, depth: .33, phase: 1.06, split: .44, colors: [6, 1] },
  { lane: .52, tilt: -.07, depth: .18, phase: 1.25, split: .47, colors: [0, 2] }
];

export function planAmbientFlight(group, width, seed = 0) {
  const haloMargin = Math.max(.18, 270 / width);
  const tail = .17 + group.depth * .44;
  const fade = .10 + group.depth * .045;
  const speed = .016 + group.depth * .039;
  const branchTail = tail * .78;
  const entry = -haloMargin;
  // The slowest branch also needs enough distance for its entire afterimage to leave.
  const exit = Math.max(1 + haloMargin + tail + fade,
    firstFork + (1 + haloMargin + branchTail + fade - firstFork) / slowest);
  return {
    group, haloMargin, tail, branchTail, fade, entry, exit, speed, seed,
    copies: group.depth <= .4 ? 2 : 1
  };
}

function branchesFor(plan, cycle, copy) {
  const { group, seed } = plan;
  let state = (seed ^ Math.imul(Math.round(group.phase * 1000), 1597334677) ^
    Math.imul(cycle + 1, 1103515245) ^ Math.imul(copy + 1, 214013)) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const upper = group.lane < .30;
  const countRoll = random();
  const count = !upper && countRoll < .10 ? 0 : countRoll < .46 ? 1 : countRoll < .88 ? 2 : 3;
  const colorStep = Math.floor(random() * 8);
  let lastFork = clamp(group.split + (random() - .5) * (upper ? .38 : .52), upper ? .02 : firstFork, .58);
  let side = random() < .5 ? -1 : 1;
  const branches = [];
  for (let index = 0; index < count; index += 1) {
    if (index) lastFork += .056 + random() * .136;
    if (lastFork > .81) break;
    const merge = random() < .59 || (upper && !index)
      ? Math.min(upper ? .94 : 1.09, lastFork + .27 + random() * (upper ? .28 : .46))
      : null;
    const speed = slowest + random() * .19;
    branches.push({
      fork: lastFork, merge, speed, side, bend: .10 + random() * .16,
      height: .55 + random() * .83, lag: .055 + random() * .11,
      color: (group.colors[index % group.colors.length] + colorStep + index) % 8
    });
    side *= -1;
  }
  return branches;
}

export function ambientBranchOffset(branch, position) {
  const out = smooth(clamp((position - branch.fork) / branch.bend, 0, 1));
  if (branch.merge === null) return out;
  const back = smooth(clamp((branch.merge - position) / (branch.bend * .95), 0, 1));
  return out * back;
}

function branchAt(branch, plan, position) {
  const { fork, merge, lag, speed } = branch;
  const joined = merge !== null && position >= merge;
  let head = fork + (position - fork) * speed;
  if (merge !== null) {
    const progress = clamp((position - fork) / (merge - fork), 0, 1);
    head = position <= fork ? position : fork + (merge - fork) * progress *
      (1 - lag * Math.sin(Math.PI * progress) ** 2);
  }
  const movement = joined ? position : head;
  return {
    ...branch, head, joined,
    tail: Math.max(fork, movement - plan.branchTail),
    trace: Math.max(fork, movement - plan.branchTail - plan.fade)
  };
}

export function ambientFlightAt(plan, time, copy) {
  const { entry, exit, speed, group } = plan;
  const span = exit - entry;
  const offset = group.phase - .29 - entry + copy * span / plan.copies;
  const traveled = offset + time * speed;
  const cycle = Math.floor(traveled / span);
  const position = entry + traveled % span;
  const main = { head: position, tail: position - plan.tail, trace: position - plan.tail - plan.fade };
  const branches = branchesFor(plan, cycle, copy).map(branch => branchAt(branch, plan, position));
  return { main, branches };
}
