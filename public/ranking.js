import { lowerBound } from './graph.js';
import { avatar, formatNumber, get } from './ui.js';

const limit = 10;
const rowHeight = 41;
const tones = [
  ['#8cc8f5', '#11788e'], ['#d8aaf5', '#9b427f'], ['#f5bb82', '#a77b20'],
  ['#87dfb3', '#147f7f'], ['#f7a0ba', '#ad4373'], ['#aea7f6', '#655b9d']
];

const displayName = author => author.login ? '@' + author.login : author.name || 'Unknown author';
const compareRank = (a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.order - b.order;

export function buildCommitRanking(nodes, start, end) {
  const first = lowerBound(nodes, start, 'index');
  const last = lowerBound(nodes, end + 1, 'index');
  const knownIds = new Map();
  for (let i = first; i < last; i += 1) {
    const { login, accountId } = nodes[i];
    if (login && accountId) knownIds.set(login.toLowerCase(), accountId);
  }
  const authors = new Map();
  for (let i = first; i < last; i += 1) {
    const commit = nodes[i];
    const login = commit.login?.toLowerCase();
    const accountId = commit.accountId || knownIds.get(login);
    const key = accountId ? 'id:' + accountId : login ? 'login:' + login :
      commit.authorKey ? 'author:' + commit.authorKey : 'commit:' + commit.id;
    let author = authors.get(key);
    if (!author) {
      author = { key, profile: commit, entries: [], order: commit.index };
      authors.set(key, author);
    } else if (!author.profile.avatar && commit.avatar) {
      author.profile = commit;
    }
    author.entries.push(commit);
  }

  let scale = 1;
  for (const author of authors.values()) {
    scale = Math.max(scale, author.entries.length);
    author.name = displayName(author.profile);
  }
  return {
    at(entryIndex) {
      const rows = [];
      let totalAuthors = 0;
      for (const author of authors.values()) {
        if (author.order > entryIndex) break;
        const count = lowerBound(author.entries, entryIndex + 1, 'index');
        totalAuthors += 1;
        const row = { key: author.key, profile: author.profile, count, name: author.name, order: author.order };
        if (rows.length === limit && compareRank(row, rows.at(-1)) >= 0) continue;
        let index = rows.length;
        while (index > 0 && compareRank(row, rows[index - 1]) < 0) index -= 1;
        rows.splice(index, 0, row);
        if (rows.length > limit) rows.pop();
      }
      return { rows, scale, totalAuthors };
    }
  };
}
