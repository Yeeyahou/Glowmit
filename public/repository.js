const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const repoPattern = /^[A-Za-z0-9_.-]{1,100}$/;

export function parseRepository(input) {
  let value = input.trim();
  if (/^(www\.)?github\.com\//i.test(value)) value = 'https://' + value;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) ||
        !['github.com', 'www.github.com'].includes(url.hostname) ||
        url.username || url.password || url.port) return null;
    const [owner = '', path = ''] = url.pathname.slice(1).split('/');
    const name = path.replace(/\.git$/i, '');
    if (!ownerPattern.test(owner) || !repoPattern.test(name) || /^\.+$/.test(name)) return null;
    const fullName = owner + '/' + name;
    return { owner, name, fullName, url: 'https://github.com/' + fullName };
  } catch {
    return null;
  }
}
