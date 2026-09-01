export const get = id => document.getElementById(id);
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateTime = new Intl.DateTimeFormat('en-US', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZoneName: 'short'
});
const shortDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const n = new Intl.NumberFormat('en-US');

export const formatNumber = value => n.format(value);
export const dateOnly = time => shortDate.format(time);
export function fullDate(time) {
  const values = Object.fromEntries(dateTime.formatToParts(time).map(part => [part.type, part.value]));
  const suffix = zone === 'Asia/Seoul' ? 'KST' : values.timeZoneName;
  return values.month + ' ' + values.day + ', ' + values.year + ' · ' +
    values.hour + ':' + values.minute + (suffix ? ' ' + suffix : '');
}

export function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const use = document.createElementNS(namespace, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

export function setIcon(button, name) {
  button.querySelector('use').setAttribute('href', '#i-' + name);
}

export function avatar(entry) {
  const wrapper = document.createElement('span');
  wrapper.className = 'avatar';
  wrapper.setAttribute('aria-hidden', 'true');
  const placeholder = () => {
    wrapper.textContent = (Array.from(entry.login || entry.name || '')[0] ?? '·').toUpperCase();
  };
  if (entry.avatar) {
    const image = document.createElement('img');
    image.alt = '';
    image.src = entry.avatar;
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', placeholder, { once: true });
    wrapper.append(image);
  } else placeholder();
  return wrapper;
}
