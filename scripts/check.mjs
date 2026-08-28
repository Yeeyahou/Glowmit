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
