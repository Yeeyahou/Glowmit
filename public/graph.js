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
