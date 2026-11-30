export function demoHistory() {
  const base = Date.UTC(2026, 8, 8, 2, 12);
  const minute = 60_000;
  const at = hours => base + Math.round(hours * 60) * minute;
  const people = [
    { login: 'minseo', name: '민서' },
    { login: 'june', name: '준' },
    { login: 'ara', name: '아라' },
    { login: 'noel', name: '노엘' }
  ];
  const commits = [];
  const ids = {};
  const commit = (key, parents, hours, person, message) => {
    const id = (0x874a260 + commits.length * 0x170b9d).toString(16).padEnd(40, '0');
    ids[key] = id;
    commits.push({ id, parents: parents.map(parent => ids[parent]), time: at(hours), authored: at(hours), ...people[person], message });
  };
  commit('a', [], 0, 0, 'Initialize repository');
  commit('b', ['a'], 1.6, 0, 'Add the playback controls');
  commit('c', ['b'], 3.4, 0, 'Build the commit timeline');
  commit('d', ['c'], 23, 0, 'Add repository metadata');
  commit('c1', ['c'], 24, 1, 'Draw the first light trail');
  commit('d1', ['d'], 27, 2, 'Add palette tokens');
  commit('e', ['d'], 46, 0, 'Keep the scrubber in sync');
  commit('c2', ['c1'], 50, 1, 'Layer the glow and afterimage');
  commit('d2', ['d1'], 51, 2, 'Tune light mode contrast');
  commit('f', ['e'], 53, 0, 'Make playback keyboard accessible');
  commit('c3', ['c2'], 74, 1, 'Animate the branch split');
  commit('m1', ['f', 'c3'], 77, 0, 'Merge light trails');
  commit('g', ['m1'], 80, 0, 'Refine camera movement');
  commit('m2', ['g', 'd2'], 98, 2, 'Merge the light mode palette');
  commit('r1', ['m2'], 102, 3, 'Add PR markers');
  commit('r2', ['r1'], 120, 3, 'Show the author beside the commit');
  commit('h', ['m2'], 121, 0, 'Keep paths legible at a distance');
  commit('j1', ['h'], 140, 1, 'Add a second wave to the light trail');
  commit('m3', ['h', 'r2'], 145, 0, 'Merge repository activity markers');
  commit('j2', ['j1'], 169, 1, 'Fade the glow after a merge');
  commit('j3', ['j2'], 172, 1, 'Keep the centerline sharp');
  commit('i', ['m3'], 173, 0, 'Polish the timeline');
  commit('m4', ['i', 'j3'], 193, 0, 'Merge layered light motion');
  commit('z', ['m4'], 198, 0, 'Finish the first replay');

  const event = (type, hours, person, extra) => ({
    id: type + ':' + hours, type, time: at(hours), ...people[person], ...extra
  });
  const events = [
    event('branch', 6, 1, { ref: 'light-trails', anchor: ids.c }),
    event('branch', 24.5, 2, { ref: 'light-theme', anchor: ids.d }),
    event('pr-open', 50.1, 1, { number: 8, ref: 'light-trails', anchor: ids.c2, headCommit: ids.c3, message: 'Draw light trails' }),
    event('pr-review', 75, 2, { number: 8, anchor: ids.c3, message: 'Review the branch animation' }),
    event('pr-merge', 77.01, 0, { number: 8, ref: 'light-trails', anchor: ids.m1, message: 'Draw light trails' }),
    event('pr-merge', 98.02, 2, { number: 12, ref: 'light-theme', anchor: ids.m2, headCommit: ids.d2, message: 'Tune light mode' }),
    event('branch', 126, 1, { ref: 'light-motion', anchor: ids.h }),
    event('pr-merge', 145.01, 0, { number: 16, ref: 'activity', anchor: ids.m3, headCommit: ids.r2, message: 'Add activity markers' }),
    event('pr-merge', 193.01, 0, { number: 21, ref: 'light-motion', anchor: ids.m4, headCommit: ids.j3, message: 'Layer the motion of light' })
  ];
  return {
    demo: true, repository: { fullName: 'glowmit / sample' }, commits, events,
    defaultBranch: 'main', branches: [{ name: 'main', id: ids.z }], partialActivity: false
  };
}
