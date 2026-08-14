import { clamp, smooth } from './glow.js';

const firstFork = -.12;
const slowest = .79;

export const ambientGroups = [
  { lane: .23, tilt: -.14, depth: 1, phase: .97, split: .16, colors: [0, 2] },
  { lane: .80, tilt: .07, depth: .92, phase: .89, split: .18, colors: [4, 1] },
  { lane: .66, tilt: -.04, depth: .53, phase: .71, split: .31, colors: [2, 5] },
  { lane: .075, tilt: .09, depth: .38, phase: .51, split: .12, colors: [3, 0] },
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
