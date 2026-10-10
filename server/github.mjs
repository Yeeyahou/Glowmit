import { indexAuthors, reuseAuthorProfiles } from '../public/authors.js';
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
  if (!user?.login) return {};
  const accountId = Number.isSafeInteger(user.id) && user.id > 0 ? user.id : undefined;
  return {
    login: user.login, accountId,
    avatar: httpsUrl(user.avatar_url, ['avatars.githubusercontent.com', 'github.com']) ??
      (accountId ? 'https://avatars.githubusercontent.com/u/' + accountId + '?s=80' : undefined)
  };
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

async function resolveMissingAuthors(repo, commits, signal) {
  const groups = [...indexAuthors(commits).values()]
    .filter(group => !group.some(entry => entry.login))
    .sort((a, b) => b.length - a.length)
    .slice(0, token ? 12 : 6);

  for (let offset = 0; offset < groups.length; offset += 3) {
    await Promise.all(groups.slice(offset, offset + 3).map(async group => {
      const sample = group.at(-1);
      Object.assign(sample, await commitAuthor(repo, sample.id, signal, { anonymous: false }));
    }));
  }
}

export async function collectEvents(repo, graph, signal) {
  const base = '/repos/' + repo.fullName;
  const budget = token ? { activities: 12, pulls: 10, commits: 12, timelines: 40 } :
    { activities: 3, pulls: 3, commits: 4, timelines: 10 };
  const commitsById = new Map(graph.commits.map(commit => [commit.id, commit]));
  const { layout } = primaryPaths({ ...graph, events: [] }, commitsById, graph.commits.at(-1)?.id);
  const peer = layout.find(branch => branch.name !== graph.defaultBranch)?.name;
  const commitPages = Math.min(budget.commits, Math.max(peer ? 2 : 1, Math.ceil(graph.commits.length / 100)));
  const peerPages = peer ? Math.floor(commitPages / 2) : 0;
  const [activity, pulls, ...accounts] = await Promise.all([
    pages(base + '/activity?per_page=100', budget.activities, signal),
    pages(base + '/pulls?state=all&sort=updated&direction=desc&per_page=100', budget.pulls, signal),
    pages(base + '/commits?per_page=100', commitPages - peerPages, signal),
    ...(peer ? [pages(base + '/commits?per_page=100&sha=' + encodeURIComponent(peer), peerPages, signal)] : [])
  ]);
  const accountsBySha = new Map(accounts.flatMap(page => page.items)
    .filter(item => item.author?.login).map(item => [item.sha, account(item.author)]));
  for (const commit of graph.commits) Object.assign(commit, accountsBySha.get(commit.id));

  const activities = normalizeActivity(activity.items, repo, commitsById);
  const authorResolution = accountsBySha.size
    ? resolveMissingAuthors(repo, graph.commits, signal).catch(() => {})
    : Promise.resolve();
  const selected = pulls.items.slice(0, budget.timelines);
  const timelines = new Map();
  for (let offset = 0; offset < selected.length; offset += 5) {
    const group = await Promise.all(selected.slice(offset, offset + 5).map(pull => pullHistory(pull, base, signal)));
    for (const timeline of group) timelines.set(timeline.number, timeline);
  }
  const mergeActivity = new Map();
  for (const event of activities) {
    if (event.type === 'pr-merge' && event.result) {
      const records = mergeActivity.get(event.result) || [];
      records.push(event);
      mergeActivity.set(event.result, records);
    }
  }
  const merged = new Set();
  const events = [];
  const now = Date.now();

  for (const pr of pulls.items) {
    if (!Number.isInteger(pr.number)) continue;
    const url = repo.url + '/pull/' + pr.number;
    const common = {
      number: pr.number, message: String(pr.title ?? '').slice(0, 300), ref: pr.head?.ref,
      baseRef: pr.base?.ref, url
    };
    const opened = Date.parse(pr.created_at);
    const mergeTime = Date.parse(pr.merged_at);
    const timeline = timelines.get(pr.number)?.items ?? [];
    if (Number.isFinite(opened)) {
      const head = pr.head?.repo?.full_name?.toLowerCase() === repo.fullName.toLowerCase()
        ? validSha(pr.head.sha) : undefined;
      events.push({ ...common, ...account(pr.user), type: 'pr-open', id: 'pr:' + pr.number + ':open', time: opened,
        headCommit: commitsById.has(head) ? head : undefined });
    }
    if (Number.isFinite(mergeTime)) {
      const result = validSha(pr.merge_commit_sha);
      const match = mergeActivity.get(result)?.find(event =>
        !merged.has(event.id) && Math.abs(event.time - mergeTime) < 300_000 &&
        (!event.ref || event.ref === pr.base?.ref));
      if (match) merged.add(match.id);
      const mergeEvent = timeline.find(entry => entry.event === 'merged');
      events.push({
        ...common, ...(match ? account({ login: match.login, id: match.accountId, avatar_url: match.avatar }) : {}),
        ...account(pr.merged_by || mergeEvent?.actor), type: 'pr-merge',
        id: 'pr:' + pr.number + ':merge', time: mergeTime, anchor: commitsById.has(result) ? result : undefined,
        commitUrl: commitsById.has(result) ? repo.url + '/commit/' + result : undefined
      });
    }
    const types = { closed: 'pr-close', reopened: 'pr-reopen', reviewed: 'pr-review' };
    for (const event of timeline) {
      const type = types[event.event];
      const time = Date.parse(event.submitted_at || event.created_at);
      if (!type || !Number.isFinite(time) || time > now + 86_400_000) continue;
      if (type === 'pr-close' && Number.isFinite(mergeTime) && Math.abs(time - mergeTime) < 300_000) continue;
      if (type === 'pr-review' && String(event.state).toLowerCase() === 'pending') continue;
      events.push({
        ...common, ...account(event.actor || event.user), type, time,
        id: 'pr:' + pr.number + ':' + type + ':' + (event.id ?? time),
        url: httpsUrl(event.html_url, ['github.com']) ?? url,
        anchor: commitsById.has(event.commit_id) ? event.commit_id : undefined
      });
    }
    const closed = Date.parse(pr.closed_at);
    if (!Number.isFinite(mergeTime) && Number.isFinite(closed) &&
        !timeline.some(event => event.event === 'closed' && Math.abs(Date.parse(event.created_at) - closed) < 300_000)) {
      events.push({ ...common, type: 'pr-close', id: 'pr:' + pr.number + ':closed', time: closed });
    }
  }

  for (const event of activities) if (!merged.has(event.id)) events.push(event);
  const unique = [...new Map(events.map(event => [event.id, event])).values()];
  await authorResolution;
  signal.throwIfAborted();
  reuseAuthorProfiles(graph.commits, unique);
  return {
    events: unique,
    partialActivity: activity.incomplete || pulls.incomplete ||
      selected.length !== pulls.items.length || [...timelines.values()].some(timeline => timeline.incomplete)
  };
}

const authorCache = new Map();
export async function commitAuthor(repo, sha, signal, { anonymous = true } = {}) {
  if (!validSha(sha)) return {};
  const key = repo.fullName.toLowerCase() + '/' + sha;
  if (authorCache.has(key)) return authorCache.get(key);
  const result = await readGitHub('/repos/' + repo.fullName + '/commits/' + sha, signal, { anonymous });
  const author = account(result.data?.author);
  if (result.status === 200) authorCache.set(key, author);
  while (authorCache.size > 500) authorCache.delete(authorCache.keys().next().value);
  return author;
}
