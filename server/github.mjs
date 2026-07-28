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
