import { indexAuthors } from './authors.js';
import { primaryPaths } from './primary.js';

export const eventLabels = {
  commit: 'Commit', merge: 'Merge commit', branch: 'Branch created', delete: 'Branch deleted',
  push: 'Push', 'force-push': 'Force push', 'pr-open': 'PR opened', 'pr-merge': 'PR merged',
  'pr-close': 'PR closed', 'pr-reopen': 'PR reopened', 'pr-review': 'PR reviewed'
};

export function label(entry) {
  return eventLabels[entry.type] + (entry.number ? ' #' + entry.number : '');
}

export function lowerBound(items, value, key) {
  let left = 0;
  let right = items.length;
  while (left < right) {
    const center = (left + right) >>> 1;
    if (items[center][key] < value) left = center + 1;
    else right = center;
  }
  return left;
}

function sortCommits(commits, byId) {
  const children = new Map();
  const degree = new Map();
  for (const commit of commits) {
    const parents = new Set(commit.parents.filter(id => byId.has(id)));
    degree.set(commit.id, parents.size);
    for (const id of parents) {
      if (!children.has(id)) children.set(id, []);
      children.get(id).push(commit);
    }
  }
  const heap = [];
  const sooner = (a, b) => a.time < b.time || (a.time === b.time && a.id < b.id);
  function enqueue(commit) {
    let position = heap.length;
    heap.push(commit);
    while (position) {
      const parent = (position - 1) >>> 1;
      if (!sooner(commit, heap[parent])) break;
      heap[position] = heap[parent];
      position = parent;
    }
    heap[position] = commit;
  }
  function dequeue() {
    const first = heap[0];
    const last = heap.pop();
    if (!heap.length) return first;
    let index = 0;
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && sooner(heap[child + 1], heap[child])) child += 1;
      if (!sooner(heap[child], last)) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
    return first;
  }
  for (const commit of commits) if (!degree.get(commit.id)) enqueue(commit);
  const sorted = [];
  while (heap.length) {
    const commit = dequeue();
    sorted.push(commit);
    for (const child of children.get(commit.id) ?? []) {
      const remaining = degree.get(child.id) - 1;
      degree.set(child.id, remaining);
      if (!remaining) enqueue(child);
    }
  }
  return { sorted, children };
}

function assignLanes(sorted, byId, primary, hasPeer) {
  const plans = new Map();
  const occupied = new Set();
  let nextColor = 0;
  function newLane() {
    let index = 0;
    let lane;
    do {
      index += 1;
      const position = ((index + 1) >>> 1) + (hasPeer ? .37 : 0);
      lane = index % 2 ? -position : position;
    } while (occupied.has(lane));
    return { lane, color: nextColor++ % 8 };
  }
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const node = sorted[index];
    const route = primary.get(node.id) ?? plans.get(node.id) ?? newLane();
    Object.assign(node, route);
    occupied.delete(route.lane);
    node.parents.forEach((id, parentIndex) => {
      if (primary.has(id) || plans.has(id) || !byId.has(id)) return;
      const plan = parentIndex === 0 && !route.primaryWeight && !occupied.has(route.lane) ? route : newLane();
      plans.set(id, plan);
      occupied.add(plan.lane);
    });
  }
}

function edgeIndex(edges, start = 0, end = edges.length) {
  if (start === end) return null;
  const center = (start + end) >>> 1;
  const edge = edges[center];
  const left = edgeIndex(edges, start, center);
  const right = edgeIndex(edges, center + 1, end);
  return { edge, left, right, max: Math.max(edge.to.x, left?.max ?? -Infinity, right?.max ?? -Infinity) };
}

export function visibleEdges(tree, start, end, result = [], max = 1500) {
  if (!tree || tree.max < start || result.length >= max) return result;
  visibleEdges(tree.left, start, end, result, max);
  if (tree.edge.from.x <= end && tree.edge.to.x >= start && result.length < max) {
    result.push(tree.edge);
  }
  if (tree.edge.from.x <= end) visibleEdges(tree.right, start, end, result, max);
  return result;
}

export function buildGraph(history) {
  const commits = history.commits.map(commit => ({ ...commit }));
  const byId = new Map(commits.map(commit => [commit.id, commit]));
  const { sorted, children } = sortCommits(commits, byId);
  const { routes, layout } = primaryPaths(history, byId, sorted.at(-1)?.id);
  assignLanes(sorted, byId, routes, layout.length > 1);
  for (const node of sorted) {
    node.type = node.parents.length > 1 ? 'merge' : 'commit';
    node.split = (children.get(node.id)?.length ?? 0) > 1;
    node.url = history.demo ? undefined : history.repository.url + '/commit/' + node.id;
  }

  const events = history.events.map(event => ({ ...event, node: byId.get(event.anchor) }))
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  const entries = [];
  let eventIndex = 0;
  for (const node of sorted) {
    while (eventIndex < events.length && events[eventIndex].time < node.time) {
      entries.push(events[eventIndex++]);
    }
    entries.push(node);
  }
  while (eventIndex < events.length) entries.push(events[eventIndex++]);

  let x = 0;
  let clock = 0;
  const commitCounts = [0];
  const byAnchor = new Map();
  entries.forEach((entry, index) => {
    const isCommit = Boolean(entry.parents);
    const special = entry.type === 'merge' || entry.type === 'pr-merge';
    const highlight = special || entry.split || entry.type === 'branch';
    const companion = !isCommit && entry.node && entries[index - 1] === entry.node &&
      Math.abs(entry.time - entry.node.time) < 300_000;
    if (index) x += companion ? 25 : highlight ? 105 : isCommit ? 59 : 47;
    entry.x = x;
    entry.index = index;
    entry.clock = clock;
    clock += companion ? .68 : special ? 4.1 : highlight ? 3.4 : isCommit ? 1.36 : 1.08;
    commitCounts.push(commitCounts.at(-1) + Number(isCommit));
    if (entry.node) {
      if (!byAnchor.has(entry.node.id)) byAnchor.set(entry.node.id, []);
      byAnchor.get(entry.node.id).push(entry);
    }
  });

  const edges = [];
  for (const to of sorted) {
    to.parents.forEach((id, index) => {
      const from = byId.get(id);
      if (!from) return;
      const divergent = to.lane !== from.lane;
      const primaryWeight = from.primaryWeight && to.primaryWeight
        ? (index === 0 ? to.primaryWeight : from.primaryWeight) : 0;
      let color = to.color;
      if (!primaryWeight && to.primaryWeight) color = from.color;
      else if (!primaryWeight && divergent && to.parents.length > 1 && index > 0) color = from.color;
      edges.push({
        from, to, color, primaryWeight, phase: (from.index % 23) * 0.63 + to.color,
        main: Boolean(primaryWeight && from.lane === 0 && to.lane === 0)
      });
    });
  }
  edges.sort((a, b) => a.from.x - b.from.x || a.to.x - b.to.x);
  return { entries, nodes: sorted, edges: edgeIndex(edges), commitCounts, history, byAnchor,
    primaryBranches: layout, authorGroups: indexAuthors(sorted) };
}

export function makeSelection(graph, start, end) {
  const first = graph.entries[start];
  const last = graph.entries[end];
  const units = last.clock - first.clock;
  const seconds = units ? units * .22 : 2.1;
  return { first, last, start, end, units, seconds };
}

export function pointInTime(graph, selection, progress) {
  const { first, last, start, end, units } = selection;
  const clock = first.clock + units * progress;
  if (progress >= 1 || start === end) return { entry: last, x: last.x, clock };
  const next = lowerBound(graph.entries, clock + 1e-8, 'clock');
  const entry = graph.entries[Math.max(start, Math.min(end, next - 1))];
  const after = graph.entries[entry.index + 1] ?? last;
  const t = (clock - entry.clock) / (after.clock - entry.clock || 1);
  return { entry, x: entry.x + (after.x - entry.x) * Math.min(1, Math.max(0, t)), clock };
}
