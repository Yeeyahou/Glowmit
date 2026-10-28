import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readGitHub, collectEvents } from './github.mjs';

const run = promisify(execFile);
const maxCommits = 100_000;
const historyCache = new Map();
const cacheTime = 5 * 60_000;
const authorSecret = randomBytes(32);

export class HistoryError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function git(args, signal) {
  const bundled = process.env.GLOWMIT_BUNDLED_GIT === '1';
  const gitDirectory = join(process.cwd(), 'server', 'vercel-git');
  const env = {
    PATH: process.env.PATH,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ASKPASS: '/usr/bin/false',
    ...(bundled ? {
      PATH: gitDirectory + ':' + process.env.PATH,
      GIT_EXEC_PATH: gitDirectory,
      LD_LIBRARY_PATH: join(gitDirectory, 'lib'),
      GIT_SSL_CAINFO: join(gitDirectory, 'ca-bundle.crt')
    } : {}),
    ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}),
    ...(process.env.NO_PROXY ? { NO_PROXY: process.env.NO_PROXY } : {})
  };
  return run(bundled ? join(gitDirectory, 'git') : 'git', [
    '-c', 'credential.helper=', '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always', '-c', 'http.lowSpeedLimit=500',
    '-c', 'http.lowSpeedTime=15', ...args
  ], { env, signal, timeout: 65_000, maxBuffer: 48 * 1024 * 1024 });
}

function authorKey(address, repository) {
  const email = address.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email === 'noreply@github.com') return undefined;
  const numeric = email.match(/^(\d+)\+[^@]+@users\.noreply\.github\.com$/)?.[1];
  const handle = numeric ? 'github:' + numeric : 'email:' + email;
  return createHmac('sha256', authorSecret).update(repository + '\0' + handle).digest('base64url').slice(0, 22);
}

export function parseGitLog(output, repository = '') {
  const fields = output.split('\0');
  const commits = [];
  for (let index = 0; index + 6 < fields.length; index += 7) {
    const [id, parents, time, authored, name, email, message] = fields.slice(index, index + 7);
    if (!/^[a-f0-9]{40,64}$/.test(id)) continue;
    commits.push({
      id, parents: parents ? parents.split(' ') : [], time: Number(time) * 1000,
      authored: Number(authored) * 1000, name: name.slice(0, 200),
      authorKey: authorKey(email, repository), message: message.slice(0, 300)
    });
  }
  return commits;
}

async function readCommitGraph(repo, signal) {
  const directory = await mkdtemp(join(tmpdir(), 'glowmit-'));
  const target = join(directory, 'repository');
  try {
    await git(['clone', '--bare', '--quiet', '--filter=tree:0', '--', repo.url + '.git', target], signal);
    const [log, refs, head] = await Promise.all([
      git(['-C', target, 'log', '--all', '--topo-order', '--reverse', '-z',
        '--format=%H%x00%P%x00%ct%x00%at%x00%an%x00%ae%x00%s', '-n' + (maxCommits + 1)], signal),
      git(['-C', target, 'for-each-ref', '--format=%(objectname)%09%(refname)', 'refs/heads/'], signal),
      git(['-C', target, 'symbolic-ref', '--short', 'HEAD'], signal)
    ]);
    const commits = parseGitLog(log.stdout, repo.fullName.toLowerCase());
    if (!commits.length) throw new HistoryError('empty', 'This repository has no commits yet.');
    if (commits.length > maxCommits) {
      throw new HistoryError('large', 'This repository has more than 100,000 commits. Try a smaller repository or the demo.');
    }
    const branches = refs.stdout.trim().split('\n').filter(Boolean).map(line => {
      const [id, ref] = line.split('\t');
      return { id, name: ref.slice('refs/heads/'.length) };
    });
    return { commits, branches, defaultBranch: head.stdout.trim() };
  } catch (error) {
    if (signal.aborted || error instanceof HistoryError) throw error;
    const detail = String(error.stderr || '');
    if (/does not have any commits|no commits|empty repository/i.test(detail)) {
      throw new HistoryError('empty', 'This repository has no commits yet.');
    }
    if (/not found|could not read Username|Authentication failed/i.test(detail)) {
      throw new HistoryError('missing', 'Public repository not found. Check the link and repository visibility.');
    }
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || error.killed) {
      throw new HistoryError('large', 'Loading this history took too long. Try a smaller repository.');
    }
    throw new HistoryError('network', 'Could not load history from GitHub. Check your connection and try again.');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function loadHistory(repository, signal, update) {
  const key = repository.fullName.toLowerCase();
  const cached = historyCache.get(key);
  if (cached && Date.now() - cached.saved < cacheTime) return cached.data;

  update('Checking repository');
  const meta = await readGitHub('/repos/' + repository.fullName, signal, { anonymous: true, timeout: 5500 });
  if (meta.status === 404 || meta.data?.private) {
    throw new HistoryError('missing', 'Public repository not found. Check the link and repository visibility.');
  }

  update('Loading commit history');
  const graph = await readCommitGraph(repository, signal);
  signal.throwIfAborted();
  update('Loading GitHub activity and pull requests');
  const activity = await collectEvents(repository, graph, signal);
  signal.throwIfAborted();
  const data = {
    ...graph, ...activity, repository, demo: false
  };
  historyCache.set(key, { saved: Date.now(), data });
  while (historyCache.size > 5) historyCache.delete(historyCache.keys().next().value);
  return data;
}
