const integrationName = /^(main|master|trunk|dev|develop|development|integration|staging|production)$/i;
const activityWindow = 120 * 24 * 60 * 60 * 1000;

function firstParents(id, nodes) {
  const path = new Set();
  while (nodes.has(id) && !path.has(id)) {
    path.add(id);
    id = nodes.get(id).parents[0];
  }
  return path;
}

function countMerges(events, cutoff) {
  const merged = new Map();
  for (const event of events) {
    if (event.type !== 'pr-merge' || !event.baseRef || event.time < cutoff) continue;
    if (!merged.has(event.baseRef)) merged.set(event.baseRef, new Set());
    merged.get(event.baseRef).add(event.anchor || event.result || event.id);
  }
  return merged;
}

function activity(ref, path, shared, nodes, now, merged) {
  let score = Math.min(60, merged.get(ref.name)?.size ?? 0) * .7;
  for (const id of path) {
    if (shared.has(id)) break;
    const age = Math.max(0, now - nodes.get(id).time);
    if (age < activityWindow) score += .46 + .54 * (1 - age / activityWindow);
  }
  return score;
}

export function primaryPaths(history, nodes, fallback) {
  const refs = history.branches.filter(ref => nodes.has(ref.id));
  const defaultRef = refs.find(ref => ref.name === history.defaultBranch) ??
    refs.find(ref => integrationName.test(ref.name)) ?? { name: history.defaultBranch, id: fallback };
  const defaultPath = firstParents(defaultRef.id, nodes);
  const newest = refs.reduce((time, ref) => Math.max(time, nodes.get(ref.id).time), nodes.get(defaultRef.id)?.time ?? 0);
  const merged = countMerges(history.events, newest - activityWindow);
  const strongTargets = refs.filter(ref => (merged.get(ref.name)?.size ?? 0) >= 4)
    .sort((a, b) => merged.get(b.name).size - merged.get(a.name).size).slice(0, 6);
  const candidates = [...new Set([...refs.filter(ref => integrationName.test(ref.name)), ...strongTargets])]
    .filter(ref => ref !== defaultRef);
  let peer;
  for (const ref of candidates) {
    const path = firstParents(ref.id, nodes);
    const score = activity(ref, path, defaultPath, nodes, newest, merged);
    if (score <= 0) continue;
    if (!peer || score > peer.score || (score === peer.score && ref.name < peer.ref.name)) {
      peer = { ref, path, score };
    }
  }
  const routes = new Map();
  const layout = [];
  function place(ref, path, lane, weight) {
    layout.push({ name: ref.name, lane, weight });
    for (const id of path) {
      if (!routes.has(id)) routes.set(id, { lane, color: -1, primaryWeight: weight, primaryName: ref.name });
    }
  }
  if (!peer) {
    place(defaultRef, defaultPath, 0, 6);
    return { routes, layout };
  }
  const defaultScore = activity(defaultRef, defaultPath, peer.path, nodes, newest, merged);
  const share = peer.score / (defaultScore + peer.score);
  if (peer.ref.id === defaultRef.id) {
    const focused = share > .60 ? peer : { ref: defaultRef, path: defaultPath };
    place(focused.ref, focused.path, 0, 6);
  } else if (share >= .40 && share <= .60) {
    // Shared first-parent commits form one centered stem before the two paths part.
    for (const id of defaultPath) {
      if (peer.path.has(id)) routes.set(id, { lane: 0, color: -1, primaryWeight: 5 });
    }
    place(defaultRef, defaultPath, -.45, 5);
    place(peer.ref, peer.path, .45, 5);
  } else if (share > .60) {
    place(peer.ref, peer.path, 0, 6);
    place(defaultRef, defaultPath, .64, 4);
  } else {
    place(defaultRef, defaultPath, 0, 6);
    place(peer.ref, peer.path, .64, 4);
  }
  return { routes, layout };
}
