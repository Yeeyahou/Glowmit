import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { parseRepository } from '../public/repository.js';
import { buildGraph, makeSelection, pointInTime, visibleEdges } from '../public/graph.js';
import { demoHistory } from '../public/demo.js';
import { drawReplay, framingScale } from '../public/light.js';
import { ambientBranchOffset, ambientFlightAt, ambientGroups, planAmbientFlight } from '../public/ambient-motion.js';
import { paletteFor } from '../public/glow.js';
import { parseGitLog } from '../server/history.mjs';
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
assert.equal(pointInTime(long, longRange, .5 / longRange.seconds).x,
  pointInTime(long, shortRange, .5 / shortRange.seconds).x, 'the same elapsed time moves the same distance');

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
const selection = makeSelection(graph, 2, graph.entries.length - 2);
assert.equal(pointInTime(graph, selection, 0).entry, selection.first);
assert.equal(pointInTime(graph, selection, 1).entry, selection.last);
const merge = graph.nodes.find(node => node.type === 'merge');
const seek = (merge.clock - selection.first.clock) / selection.units;
assert.equal(pointInTime(graph, selection, seek).entry, merge);

const full = makeSelection(graph, 0, graph.entries.length - 1);
const opening = pointInTime(graph, full, 0);
const mergeFraction = (merge.clock - full.first.clock) / full.units;
const junction = pointInTime(graph, full, mergeFraction);
let curves = 0;
const context = {
  clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() { curves += 1; },
  arc() {}, fill() {}, stroke() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, fillRect() {},
  createRadialGradient() { return { addColorStop() {} }; },
  createLinearGradient() { return { addColorStop() {} }; }
};
for (const [width, height] of [[851, 750], [390, 844]]) {
  const close = framingScale(graph, full, opening, width, height);
  const wide = framingScale(graph, full, junction, width, height);
  assert.ok(close > wide, 'a lone main branch must be framed closer than a split');
  const surface = { context, size: { width, height } };
  for (const [pose, progress, scale] of [[opening, 0, close], [junction, mergeFraction, wide]]) {
    const frame = drawReplay(surface, graph, full, pose, { follow: true, scale }, { progress, lightness: .5 });
    assert.equal(frame.map(merge).y, height / 2, 'main branch must stay vertically centered at every zoom');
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
