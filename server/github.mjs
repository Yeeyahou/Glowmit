import { reuseAuthorProfiles } from '../public/authors.js';
import { primaryPaths } from '../public/primary.js';

const api = 'https://api.github.com';
const token = process.env.GITHUB_TOKEN;
const shaPattern = /^[a-f0-9]{40,64}$/;

export async function readGitHub(path, signal, { anonymous = false, timeout = 7000 } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Glowmit' };
  if (token && !anonymous) headers.Authorization = 'Bearer ' + token;
  try {
    let url = new URL(path, api);
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    for (let hops = 0; hops < 3 && url.origin === api; hops += 1) {
      const response = await fetch(url, { headers, signal: requestSignal, redirect: 'manual' });
      if ([301, 302, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) break;
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status };
      }
      return { status: response.status, data: await response.json(), links: response.headers.get('link') };
    }
  } catch {
    signal.throwIfAborted();
  }
  return { status: 0 };
}

async function pages(path, limit, signal) {
  const items = [];
  let next = path;
  for (let page = 0; next && page < limit; page += 1) {
    const result = await readGitHub(next, signal);
    if (!Array.isArray(result.data)) return { items, incomplete: true };
    items.push(...result.data);
    next = result.links?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  }
  return { items, incomplete: Boolean(next) };
}

function httpsUrl(value, hosts) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      hosts.includes(url.hostname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function account(user) {
  return user?.login ? {
    login: user.login,
    accountId: Number.isSafeInteger(user.id) ? user.id : undefined,
    avatar: httpsUrl(user.avatar_url, ['avatars.githubusercontent.com', 'github.com'])
  } : {};
}

function validSha(value) {
  return shaPattern.test(value ?? '') && !/^0+$/.test(value) ? value : undefined;
}

function normalizeActivity(items, repo, known) {
  const types = {
    branch_creation: 'branch', branch_deletion: 'delete', push: 'push',
    force_push: 'force-push', pr_merge: 'pr-merge', merge_queue_merge: 'pr-merge'
  };
  return items.flatMap(activity => {
    const type = types[activity.activity_type || activity.push_type];
    const time = Date.parse(activity.timestamp || activity.pushed_at || activity.created_at);
    const ref = typeof activity.ref === 'string' ? activity.ref.replace(/^refs\/heads\//, '') : '';
    if (!type || !Number.isFinite(time)) return [];
    const before = validSha(activity.before);
    const after = validSha(activity.after);
    const anchor = known.has(after) ? after : type === 'delete' && known.has(before) ? before : undefined;
    const compare = before && after && before !== after && type !== 'branch' && type !== 'pr-merge';
    return [{
      id: 'activity:' + activity.id,
      type, time, ref, anchor, result: after, baseRef: type === 'pr-merge' ? ref : undefined,
      ...account(activity.actor || activity.pusher),
      url: compare ? repo.url + '/compare/' + before + '...' + after :
        anchor ? repo.url + '/commit/' + anchor : undefined
    }];
  });
}

async function pullHistory(pull, base, signal) {
  const result = await pages(base + '/issues/' + pull.number + '/timeline?per_page=100', 2, signal);
  return { number: pull.number, ...result };
}
