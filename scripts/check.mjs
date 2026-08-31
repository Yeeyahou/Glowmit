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
