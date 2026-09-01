function sameAccount(a, b) {
  if (a.accountId && b.accountId) return a.accountId === b.accountId;
  return a.login?.toLowerCase() === b.login?.toLowerCase();
}

function shareProfile(target, profile) {
  target.login ||= profile.login;
  target.accountId ||= profile.accountId;
  target.avatar ||= profile.avatar;
}

export function indexAuthors(commits) {
  const groups = new Map();
  for (const commit of commits) {
    if (!commit.authorKey) continue;
    if (!groups.has(commit.authorKey)) groups.set(commit.authorKey, []);
    groups.get(commit.authorKey).push(commit);
  }
  return groups;
}

export function fillAuthorGroup(group) {
  const known = group.filter(entry => entry.login);
  const profile = known.find(entry => entry.avatar) ?? known[0];
  if (!profile || known.some(entry => !sameAccount(entry, profile))) return;
  for (const entry of group) shareProfile(entry, profile);
}

export function reuseAuthorProfiles(commits, events) {
  const profiles = new Map();
  for (const entry of [...commits, ...events]) {
    if (!entry.avatar || !entry.login) continue;
    profiles.set('login:' + entry.login.toLowerCase(), entry);
    if (entry.accountId) profiles.set('id:' + entry.accountId, entry);
  }
  for (const entry of [...commits, ...events]) {
    if (!entry.login || entry.avatar) continue;
    const account = profiles.get('id:' + entry.accountId) ??
      profiles.get('login:' + entry.login.toLowerCase());
    if (account && sameAccount(entry, account)) shareProfile(entry, account);
  }
  for (const group of indexAuthors(commits).values()) fillAuthorGroup(group);
}
