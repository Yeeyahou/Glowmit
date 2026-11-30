import { indexAuthors } from './authors.js';
import { primaryPaths } from './primary.js';

export const replaySpeed = 250;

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

function assignBranchNames(sorted, byId, history, layout) {
  function nameTip(id, name) {
    const node = byId.get(id);
    if (name && node && !node.primaryWeight) node.branchName ??= name;
  }
  for (const branch of history.branches) nameTip(branch.id, branch.name);
  for (const event of history.events) {
    if (event.headCommit) nameTip(event.headCommit, event.ref);
    if (['push', 'force-push', 'delete'].includes(event.type)) nameTip(event.anchor, event.ref);
  }
  const sharedName = layout.map(branch => branch.name).filter(Boolean).join(' / ');
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const node = sorted[index];
    if (node.primaryWeight) {
      node.branchName = node.primaryName ?? sharedName;
    } else if (node.branchName) {
      const parent = byId.get(node.parents[0]);
      if (parent?.lane === node.lane) nameTip(parent.id, node.branchName);
    }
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
  assignBranchNames(sorted, byId, history, layout);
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
    commitCounts.push(commitCounts.at(-1) + Number(isCommit));
    if (entry.node) {
      if (!byAnchor.has(entry.node.id)) byAnchor.set(entry.node.id, []);
      byAnchor.get(entry.node.id).push(entry);
    }
  });

  const edges = [];
  const firstParentEdges = new Map();
  const junctions = new Map(sorted.filter(node => node.split || node.type === 'merge')
    .map(node => [node.id, { incoming: [], outgoing: [] }]));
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
      const edge = {
        from, to, color, primaryWeight,
        branchName: index === 0 ? to.branchName ?? (!divergent ? from.branchName : undefined) : from.branchName,
        main: Boolean(primaryWeight && from.lane === 0 && to.lane === 0)
      };
      edges.push(edge);
      if (index === 0) firstParentEdges.set(to.id, edge);
      junctions.get(from.id)?.outgoing.push(edge);
      junctions.get(to.id)?.incoming.push(edge);
    });
  }
  edges.sort((a, b) => a.from.x - b.from.x || a.to.x - b.to.x);
  return { entries, nodes: sorted, edges: edgeIndex(edges), commitCounts, history, byAnchor, junctions, firstParentEdges,
    primaryBranches: layout, authorGroups: indexAuthors(sorted) };
}

export function makeSelection(graph, start, end) {
  const first = graph.entries[start];
  const last = graph.entries[end];
  const distance = last.x - first.x;
  return { first, last, start, end, distance, seconds: distance ? distance / replaySpeed : 2.1 };
}

export function advanceReplay(selection, progress, elapsed, scale, rate) {
  const seconds = selection.distance ? selection.seconds * scale : selection.seconds;
  // Avoid catching up in a single jump after a delayed frame.
  return Math.min(1, progress + Math.min(elapsed, 50) * rate / (1000 * seconds));
}

export function pointInTime(graph, selection, progress) {
  const { first, last, start, end, distance } = selection;
  if (progress >= 1 || start === end) return { entry: last, x: last.x };
  const x = first.x + distance * progress;
  const next = lowerBound(graph.entries, x + 1e-8, 'x');
  const entry = graph.entries[Math.max(start, Math.min(end, next - 1))];
  return { entry, x: Math.max(entry.x, x) };
}
