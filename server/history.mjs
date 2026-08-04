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
  const env = {
    PATH: process.env.PATH,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ASKPASS: '/usr/bin/false',
    ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}),
    ...(process.env.NO_PROXY ? { NO_PROXY: process.env.NO_PROXY } : {})
  };
  return run('git', [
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
