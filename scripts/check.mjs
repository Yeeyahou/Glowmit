import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { parseRepository } from '../public/repository.js';
import { advanceReplay, buildGraph, makeSelection, pointInTime, replaySpeed, visibleEdges } from '../public/graph.js';
import { demoHistory } from '../public/demo.js';
import { drawDust, drawReplay, drawTimeline, framingScale, replayTrail } from '../public/light.js';
import { buildCommitRanking } from '../public/ranking.js';
import { ambientBranchOffset, ambientFlightAt, ambientGroups, planAmbientFlight } from '../public/ambient-motion.js';
import { createBloomBuffer, drawFlame, flameState, paletteFor } from '../public/glow.js';
import { parseGitLog } from '../server/history.mjs';
import { collectEvents } from '../server/github.mjs';
import { reuseAuthorProfiles } from '../public/authors.js';

const modules = ['server.mjs', ...['public', 'server'].flatMap(directory =>
  readdirSync(directory).filter(file => /\.(?:m?js)$/.test(file)).map(file => directory + '/' + file)
)];
for (const file of modules) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });

assert.equal(parseRepository('github.com/octocat/Hello-World.git/tree/main')?.url, 'https://github.com/octocat/Hello-World');
assert.equal(parseRepository('https://github.com@other.example/owner/repo'), null);
assert.equal(parseRepository('https://github.com/owner'), null);

const first = 'a'.repeat(40);
const second = 'b'.repeat(40);
const log = [[first, '', '21', '20', 'Author', '42+old-name@users.noreply.github.com', 'First'],
  [second, first, '24', '23', 'Author', '42+new-name@users.noreply.github.com', 'Second']]
  .flat().join('\0') + '\0';
const commits = parseGitLog(log);
assert.equal(commits[1].parents[0], first);
assert.equal(commits[1].authored, 23_000);
assert.equal(commits[0].authorKey, commits[1].authorKey);
assert.ok(!JSON.stringify(commits).includes('noreply.github.com'));
Object.assign(commits[1], { login: 'new-name', accountId: 42, avatar: 'https://avatars.githubusercontent.com/u/42' });
const other = { name: 'Author', authorKey: 'another-address' };
const ambiguous = [{ authorKey: 'conflict', login: 'person-a', accountId: 2 },
  { authorKey: 'conflict', login: 'person-b', accountId: 3 }, { authorKey: 'conflict' }];
reuseAuthorProfiles([...commits, other, ...ambiguous], []);
assert.equal(commits[0].avatar, commits[1].avatar);
assert.equal(other.avatar, undefined, 'a matching display name does not identify an account');
assert.equal(ambiguous[2].login, undefined, 'conflicting identities cannot fill missing profiles');

const aliasIds = ['1', '2', '3'].map(character => character.repeat(40));
const aliasCommits = aliasIds.map((id, index) => ({
  id, parents: index ? [aliasIds[index - 1]] : [], index, time: index * 1000,
  authorKey: index < 2 ? 'old-email' : 'new-email', name: index === 2 ? 'jw2' : 'j123'
}));
const repo = { fullName: 'owner/repository', url: 'https://github.com/owner/repository' };
const author = { login: 'jw123', id: 42 };
const originalFetch = globalThis.fetch;
const detailsFetched = [];
try {
  globalThis.fetch = async url => {
    if (url.pathname.endsWith('/commits')) return Response.json([{ sha: aliasIds[2], author }]);
    if (url.pathname.includes('/commits/')) {
      detailsFetched.push(url.pathname.split('/').at(-1));
      return Response.json({ author });
    }
    return Response.json([]);
  };
  await collectEvents(repo, {
    commits: aliasCommits, defaultBranch: 'main', branches: [{ name: 'main', id: aliasIds[2] }]
  }, new AbortController().signal);
} finally {
  globalThis.fetch = originalFetch;
}
assert.deepEqual(detailsFetched, [aliasIds[1]], 'look up one representative commit for the unresolved author group');
assert.ok(aliasCommits.every(commit => commit.login === 'jw123' && commit.avatar.includes('/u/42')));
assert.deepEqual(buildCommitRanking(aliasCommits, 0, 2).at(2).rows.map(row => [row.name, row.count]), [['@jw123', 3]]);

function branchingHistory(mainCount, devCount, events = []) {
  const time = Date.UTC(2026, 6, 1);
  const root = { id: 'root', parents: [], time };
  const commits = [root];
  const branches = [];
  for (const [name, count] of [['main', mainCount], ['dev', devCount]]) {
    if (!count) continue;
    let parent = root.id;
    for (let index = 1; index <= count; index += 1) {
      const id = name + index;
      commits.push({ id, parents: [parent], time: time + index * 60_000 });
      parent = id;
    }
    branches.push({ name, id: parent });
  }
  return { commits, branches, events, demo: true, defaultBranch: 'main' };
}

for (const [counts, expected] of [
  [[6, 30], [['dev', 0, 6], ['main', .64, 4]]],
  [[30, 6], [['main', 0, 6], ['dev', .64, 4]]],
  [[12, 12], [['main', -.45, 5], ['dev', .45, 5]]]
]) {
  const result = buildGraph(branchingHistory(...counts));
  assert.deepEqual(result.primaryBranches.map(branch => [branch.name, branch.lane, branch.weight]), expected);
  const nodes = new Map(result.nodes.map(node => [node.id, node]));
  assert.equal(nodes.get('root').lane, 0, 'shared history stays centered');
  const tracks = visibleEdges(result.edges, 0, Infinity);
  for (const [name, lane, weight] of expected) {
    assert.equal(nodes.get(name + '1').lane, lane);
    assert.ok(tracks.some(edge => edge.to.primaryName === name && edge.primaryWeight === weight));
  }
}

const long = buildGraph(branchingHistory(1299, 0));
const longRange = makeSelection(long, 0, long.entries.length - 1);
const shortRange = makeSelection(long, 0, 5);
assert.equal(long.entries.length, 1300);
assert.ok(longRange.seconds > 76, 'long replays must not be forced into a fixed time limit');
const longTravel = pointInTime(long, longRange, .5 / longRange.seconds).x;
const shortTravel = pointInTime(long, shortRange, .5 / shortRange.seconds).x;
assert.ok(Math.abs(longTravel - shortTravel) < 1e-7, 'the same elapsed time moves the same distance');
const boundary = long.nodes[7];
const beforeBoundary = long.firstParentEdges.get(boundary.id);
const afterBoundary = long.firstParentEdges.get(long.nodes[8].id);
const mapTrail = (x, y) => ({ x, y });
const tailBefore = replayTrail(long, beforeBoundary, boundary.x - 170, boundary.x, mapTrail);
const tailAfter = replayTrail(long, afterBoundary, boundary.x - 169, boundary.x + 1, mapTrail);
assert.equal(tailBefore.start + 1, tailAfter.start, 'the tail does not restart at a commit boundary');
assert.deepEqual(tailBefore.path(boundary.x - 100), tailAfter.path(boundary.x - 100));

const rankModel = buildCommitRanking([
  { id: 'prev', index: 0, name: 'Lee' },
  { id: 'a1', index: 1, login: 'erin' },
  { id: 'b1', index: 3, authorKey: 'b', name: 'Ji' },
  { id: 'b2', index: 4, authorKey: 'b', name: 'Ji' },
  { id: 'a2', index: 6, login: 'Erin', accountId: 10 },
  { id: 'a3', index: 7, login: 'Erin', accountId: 10 },
  { id: 'next', index: 8, authorKey: 'b', name: 'Ji' }
], 1, 7);
assert.deepEqual(rankModel.at(7).rows.map(row => row.count), [3, 2]);
assert.deepEqual(rankModel.at(4).rows.map(row => [row.name.toLowerCase(), row.count]), [['ji', 2], ['@erin', 1]]);
assert.deepEqual(rankModel.at(2).rows.map(row => row.count), [1], 'non-commit events do not increase rankings');
assert.equal(rankModel.at(4).scale, rankModel.at(7).scale, 'bar scale is stable when seeking');

const graph = buildGraph(demoHistory());
const byId = new Map(graph.nodes.map(node => [node.id, node]));
assert.equal(graph.nodes.length, 24);
assert.equal(graph.nodes.filter(node => node.type === 'merge').length, 4);
assert.ok(graph.nodes.filter(node => node.type === 'merge').every(node => node.lane === 0));
for (const node of graph.nodes) for (const id of node.parents) {
  assert.ok(byId.get(id).index < node.index, 'parents must play before their children');
}
const edges = visibleEdges(graph.edges, 0, Infinity);
assert.equal(edges.length, 27);
assert.ok(edges.some(edge => edge.from.lane !== edge.to.lane));
const findNode = message => graph.nodes.find(node => node.message === message);
assert.equal(findNode('Draw the first light trail').branchName, 'light-trails');
assert.equal(findNode('Add PR markers').branchName, 'activity');
assert.equal(findNode('Add the playback controls').branchName, 'main');
const mergeTrack = edges.find(edge => edge.from === findNode('Animate the branch split') && edge.to.type === 'merge');
assert.equal(mergeTrack.branchName, 'light-trails', 'the merging light keeps its own branch name');
assert.ok(graph.junctions.get(mergeTrack.to.id).incoming.includes(mergeTrack));
const split = graph.nodes.find(node => node.split);
assert.ok(graph.junctions.get(split.id).outgoing.some(edge => edge.to.lane !== split.lane));
const selection = makeSelection(graph, 2, graph.entries.length - 2);
assert.equal(pointInTime(graph, selection, 0).entry, selection.first);
assert.equal(pointInTime(graph, selection, 1).entry, selection.last);
const merge = graph.nodes.find(node => node.type === 'merge');
const seek = (merge.x - selection.first.x) / selection.distance;
assert.equal(pointInTime(graph, selection, seek).entry, merge);

const full = makeSelection(graph, 0, graph.entries.length - 1);
const opening = pointInTime(graph, full, 0);
const mergeFraction = (merge.x - full.first.x) / full.distance;
const junction = pointInTime(graph, full, mergeFraction);
const eventTypes = new Set();
for (const entry of graph.entries.slice(0, -1)) {
  eventTypes.add(entry.type);
  const progress = (entry.x - full.first.x) / full.distance;
  for (const scale of [.8, 1.7, 3]) {
    const next = pointInTime(graph, full, advanceReplay(full, progress, 16, scale, 1));
    assert.ok(Math.abs((next.x - entry.x) * scale - replaySpeed * .016) < 1e-7,
      'commits, event markers, and camera zoom share a screen speed');
  }
}
assert.ok(eventTypes.has('commit') && eventTypes.has('merge') && eventTypes.has('pr-merge'));
assert.equal(advanceReplay(full, 0, 200, 2, 1), advanceReplay(full, 0, 50, 2, 1),
  'a delayed frame cannot skip a large screen distance');
let curves = 0;
let compositePasses = 0;
const context = {
  clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() { curves += 1; },
  quadraticCurveTo() {},
  arc() {}, fill() {}, stroke() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, fillRect() {},
  setTransform() {}, drawImage() { compositePasses += 1; },
  createRadialGradient() { return { addColorStop() {} }; },
  createLinearGradient() { return { addColorStop() {} }; }
};
const flicker = Array.from({ length: 25 }, (_, index) => flameState(index / 24, 1.4));
assert.deepEqual(flicker[0], flameState(0, 1.4), 'the same phase and time produce the same flame');
assert.ok(flicker.every(frame => frame.energy >= .78 && frame.energy <= 1.12));
assert.ok(flicker.slice(1).filter((frame, index) => Math.abs(frame.energy - flicker[index].energy) > .03).length >= 8,
  'the head flickers several times per second');
function flameAngles(time, heading) {
  let angle = 0;
  const transforms = [];
  const halos = [];
  const rays = [];
  drawFlame({
    ...context,
    save() { transforms.push(angle); },
    restore() { angle = transforms.pop(); },
    rotate(value) { angle += value; },
    fillRect() { halos.push(angle); },
    fill() { rays.push(angle); }
  }, 50, 50, { size: 9, color: '#f2e8c5', core: '#fffbe8', lightness: 0, opacity: 1, time, phase: 1.4, heading });
  return { halos, rays };
}
const level = flameAngles(0, 0);
const curve = flameAngles(.7, .9);
assert.deepEqual(level.halos, [0, 0, 0, 0]);
assert.deepEqual(curve.halos, level.halos, 'the haze keeps its screen angle as the flame turns');
assert.notEqual(curve.rays[0], level.rays[0], 'the rays still follow the flame direction');
for (const reveal of [0, .5, 1]) {
  drawTimeline({ context, size: { width: 700, height: 65 } }, .42,
    { lightness: 0, motion: true, time: 1.4, reveal, pointerX: 380 });
}
let dustPositions = [];
const dustSurface = { size: { width: 1280, height: 210 }, context: {
  ...context, arc(x, y, radius) { dustPositions.push({ x, y, radius }); }
} };
drawDust(dustSurface, 0, 0, false);
assert.ok(dustPositions.length >= 34 && dustPositions.length <= 42);
assert.ok(dustPositions.every(grain => grain.radius >= .55 && grain.radius <= 3.09 && grain.y >= 0 && grain.y <= 210));
const earlierDust = dustPositions;
dustPositions = [];
drawDust(dustSurface, 2, 0, false);
assert.notDeepEqual(dustPositions, earlierDust, 'edge dust drifts between frames');
assert.ok(dustPositions.every((grain, index) => Math.abs(grain.x - earlierDust[index].x) > 17 ||
  grain.radius === earlierDust[index].radius), 'visible grains keep their size while drifting');
dustPositions = [];
for (let time = 0; time <= 2_400; time += 175) {
  drawDust(dustSurface, time, 0, false);
  drawDust(dustSurface, time, 1, true);
}
const smallDust = dustPositions.filter(grain => grain.radius <= 1.03).length;
const largeDust = dustPositions.filter(grain => grain.radius > 2.06).length;
const mediumDust = dustPositions.length - smallDust - largeDust;
assert.ok(smallDust > mediumDust && mediumDust > largeDust && largeDust > 0, 'large grains are the least common');
for (const [width, height] of [[851, 750], [390, 844]]) {
  const close = framingScale(graph, full, opening, width, height);
  const wide = framingScale(graph, full, junction, width, height);
  assert.ok(close > wide, 'a lone main branch must be framed closer than a split');
  const bloom = createBloomBuffer({ createElement: () => ({ getContext: () => ({ ...context }) }) });
  const surface = { context, size: { width, height }, bloom };
  for (const [pose, progress, scale] of [[opening, 0, close], [junction, mergeFraction, wide]]) {
    const priorPasses = compositePasses;
    const frame = drawReplay(surface, graph, full, pose, { follow: true, scale }, { progress, lightness: .5, motion: true });
    assert.equal(compositePasses - priorPasses, 2, 'the complete glow mask is blurred and composited once per frame');
    assert.equal(context.filter, undefined, 'each path is drawn without a canvas filter');
    assert.equal(frame.map(merge).y, height / 2, 'main branch must stay vertically centered at every zoom');
    assert.ok(frame.headHits.some(head => head.branchName === 'main'), 'the drawn primary head is labeled');
  }
}
assert.ok(curves > 0, 'branch connections must be drawn as curves');

const patterns = new Set();
let mergeCount = 0;
let independentCount = 0;
for (const width of [320, 851, 1456, 2560]) {
  for (const group of ambientGroups) {
    const plan = planAmbientFlight(group, width);
    assert.equal(plan.copies, group.depth <= .4 ? 2 : 1, 'only distant lights get an extra flight');
    const cycle = plan.exit - plan.entry;
    for (let copy = 0; copy < plan.copies; copy += 1) {
      const initial = ambientFlightAt(plan, 0, copy).main.head;
      const wrap = (cycle - (initial - plan.entry)) / plan.speed;
      const before = ambientFlightAt(plan, wrap - .001, copy);
      const after = ambientFlightAt(plan, wrap + .001, copy);
      for (const track of [before.main, ...before.branches]) {
        assert.ok(track.trace > 1 + plan.haloMargin - .001, 'the full afterimage clears the right edge before wrapping');
      }
      assert.ok(after.main.head < -plan.haloMargin + .001, 'the next flight starts beyond the left edge');
      assert.ok(after.branches.every(branch => branch.head < branch.fork), 'no branches reappear inside the frame');

      patterns.add(after.branches.map(branch => [branch.fork, branch.merge]).join('|'));
      for (const [index, branch] of after.branches.entries()) {
        assert.equal(ambientBranchOffset(branch, branch.fork), 0, 'branches meet the parent at their fork');
        if (branch.merge === null) { independentCount += 1; continue; }
        mergeCount += 1;
        const arrival = wrap + (branch.merge - plan.entry) / plan.speed;
        const meeting = ambientFlightAt(plan, arrival + 1e-6, copy);
        const child = meeting.branches[index];
        assert.equal(child.joined, true, 'the branch reaches the merge with the parent');
        assert.ok(Math.abs(child.head - meeting.main.head) < 1e-6, 'both heads share the merge location');
        assert.equal(ambientBranchOffset(child, child.merge), 0, 'a merged branch joins the parent path');
        assert.ok(ambientBranchOffset(child, (child.fork + child.merge) / 2) > 0, 'branches visibly diverge before merging');
      }
    }
  }
}
assert.ok(patterns.size >= 6 && mergeCount > 0 && independentCount > 0, 'flights use varied splits and merges');
const dark = paletteFor(0);
const light = paletteFor(1);
const blended = paletteFor(.5);
assert.notEqual(blended.core, dark.core);
assert.notEqual(blended.core, light.core);
assert.ok(blended.branches.every((color, index) => color !== dark.branches[index] && color !== light.branches[index]));

console.log('Glowmit syntax, author profiles, primary branch roles, fixed replay pacing and rendering checks passed.');
