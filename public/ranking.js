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

function makeRow(data) {
  const node = document.createElement('li');
  node.className = 'ranking-row';
  const identity = document.createElement('div');
  identity.className = 'ranking-identity';
  const name = document.createElement('span');
  name.className = 'ranking-name';
  const count = document.createElement('span');
  count.className = 'ranking-number';
  const bar = document.createElement('div');
  bar.className = 'ranking-track';
  bar.setAttribute('aria-hidden', 'true');
  const fill = document.createElement('span');
  bar.append(fill);
  identity.append(avatar(data.profile), name, count);
  node.append(identity, bar);
  const [dark, light] = tones[data.order % tones.length];
  node.style.setProperty('--rank-dark', dark);
  node.style.setProperty('--rank-light', light);
  return { node, identity, name, count, fill, photo: data.profile.avatar };
}

export function createRankingDrawer() {
  const drawer = get('ranking-drawer');
  const panel = get('ranking-panel');
  const toggle = get('ranking-toggle');
  const list = get('ranking-list');
  const empty = get('ranking-empty');
  const more = get('ranking-limit');
  const rows = new Map();
  let open = false;
  let graph;
  let selection;
  let model;
  let current;
  let lastCount;
  let drag;
  let suppressClick = false;

  function update(entryIndex) {
    current = entryIndex;
    if (!open || !selection || entryIndex === undefined) return;
    const count = graph.commitCounts[entryIndex + 1];
    if (count === lastCount) return;
    lastCount = count;
    model ??= buildCommitRanking(graph.nodes, selection.start, selection.end);
    const ranks = model.at(entryIndex);
    const visible = new Set(ranks.rows.map(row => row.key));
    for (const [key, row] of rows) {
      if (!visible.has(key)) {
        row.node.remove();
        rows.delete(key);
      }
    }
    ranks.rows.forEach((data, index) => {
      let row = rows.get(data.key);
      if (!row) {
        row = makeRow(data);
        rows.set(data.key, row);
      } else if (row.photo !== data.profile.avatar) {
        row.identity.firstElementChild.replaceWith(avatar(data.profile));
        row.photo = data.profile.avatar;
      }
      row.name.textContent = data.name;
      row.name.title = data.name;
      row.count.textContent = formatNumber(data.count);
      row.node.style.setProperty('--rank-y', index * rowHeight + 'px');
      row.node.style.zIndex = String(limit - index);
      row.fill.style.width = data.count / ranks.scale * 100 + '%';
      if (list.children[index] !== row.node) list.insertBefore(row.node, list.children[index] ?? null);
    });
    list.style.height = ranks.rows.length * rowHeight + 'px';
    empty.hidden = ranks.rows.length > 0;
    more.hidden = ranks.totalAuthors <= limit;
  }

  function setOpen(value) {
    open = value;
    drawer.dataset.open = String(open);
    panel.inert = !open;
    toggle.setAttribute('aria-expanded', String(open));
    const label = open ? 'Hide commit ranking' : 'Show commit ranking';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    if (open) update(current);
  }

  toggle.addEventListener('click', event => {
    if (!suppressClick || !event.detail) setOpen(!open);
    suppressClick = false;
  });
  toggle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    suppressClick = false;
    drag = { x: event.clientX, width: panel.offsetWidth + 8 };
    toggle.setPointerCapture(event.pointerId);
  });
  toggle.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    if (Math.abs(dx) < 5 && !drawer.hasAttribute('data-dragging')) return;
    drawer.setAttribute('data-dragging', '');
    const offset = (open ? 0 : -drag.width) + dx;
    drawer.style.setProperty('--ranking-drag', Math.min(0, Math.max(-drag.width, offset)) + 'px');
  });
  function endDrag(event) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    suppressClick = drawer.hasAttribute('data-dragging');
    drag = null;
    drawer.removeAttribute('data-dragging');
    drawer.style.removeProperty('--ranking-drag');
    if (event.type === 'pointerup' && Math.abs(dx) >= 23) setOpen(dx > 0);
  }
  toggle.addEventListener('pointerup', endDrag);
  toggle.addEventListener('pointercancel', endDrag);
  drawer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && open) { setOpen(false); toggle.focus(); }
  });

  return {
    start(nextGraph, nextSelection) {
      graph = nextGraph;
      selection = nextSelection;
      model = lastCount = current = undefined;
      rows.clear();
      list.replaceChildren();
    },
    stop() { graph = selection = model = undefined; },
    update,
    refreshAuthors() {
      model = lastCount = undefined;
      update(current);
    }
  };
}
