import { parseRepository } from './repository.js';
import { buildGraph, label } from './graph.js';
import { demoHistory } from './demo.js';
import { createPlayer } from './player.js';
import { canvasSurface, drawAmbient, drawDust } from './light.js';
import { clamp, lerp, mixColor, smooth } from './glow.js';
import { dateOnly, formatNumber, fullDate, get } from './ui.js';

const root = document.documentElement;
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(any-hover: hover) and (any-pointer: fine)');
const field = get('repository');
const rangeStart = get('range-start');
const rangeEnd = get('range-end');
const back = get('back');
const theme = get('theme');
const themeMeta = document.querySelector('meta[name="theme-color"]');
const screens = ['home', 'setup', 'replay'];
let currentScreen = 'home';
let graph;
let repository;
let request;
let start = 0;
let end = 0;
let explicitTheme;
let themeBlend = null;
let themeFrame = null;
let ambientFrame = null;
let ribbonPointer;
let ambientTime = 3.6;
let lastAmbientFrame = null;
let lastDustFrame = -Infinity;
let ambient;
let histogram;
let histogramData;
let topDust;
let bottomDust;

try { explicitTheme = localStorage.getItem('glowmit-theme'); } catch {}
const lightMode = () => root.dataset.theme === 'light';
const themeLightness = () => themeBlend ?? Number(lightMode());

ambient = canvasSurface(get('ambient-canvas'), drawStillAmbient);
histogram = canvasSurface(get('range-histogram'), drawHistogram);
topDust = canvasSurface(get('dust-top'), drawStillDust, { maxDensity: 1 });
bottomDust = canvasSurface(get('dust-bottom'), drawStillDust, { maxDensity: 1 });
const player = createPlayer({ themeLightness, reducedMotion: () => reducedMotion.matches });

function drawStillAmbient() {
  if (ambient && currentScreen !== 'replay') {
    drawAmbient(ambient, ambientTime, themeLightness(), !reducedMotion.matches, ribbonPointer);
  }
}

function drawStillDust() {
  const amount = themeLightness();
  if (topDust) drawDust(topDust, ambientTime, amount, false);
  if (bottomDust) drawDust(bottomDust, ambientTime, amount, true);
}

function ambientTick(now) {
  ambientFrame = null;
  if (document.hidden || reducedMotion.matches) return;
  if (lastAmbientFrame !== null) ambientTime += Math.min(now - lastAmbientFrame, 100) / 1000;
  lastAmbientFrame = now;
  if (currentScreen !== 'replay') drawAmbient(ambient, ambientTime, themeLightness(), true, ribbonPointer);
  if (now - lastDustFrame >= 48) {
    drawStillDust();
    lastDustFrame = now;
  }
  ambientFrame = requestAnimationFrame(ambientTick);
}

function updateAmbient() {
  lastAmbientFrame = null;
  lastDustFrame = -Infinity;
  if (ambientFrame !== null) {
    cancelAnimationFrame(ambientFrame);
    ambientFrame = null;
  }
  if (document.hidden) return;
  drawStillAmbient();
  drawStillDust();
  if (!reducedMotion.matches) ambientFrame = requestAnimationFrame(ambientTick);
}

document.addEventListener('pointermove', event => {
  if (currentScreen === 'home' && finePointer.matches && !reducedMotion.matches && event.pointerType === 'mouse') {
    ribbonPointer = { x: event.clientX, y: event.clientY };
  } else ribbonPointer = undefined;
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { ribbonPointer = undefined; });
window.addEventListener('blur', () => { ribbonPointer = undefined; });

function paintTheme(amount) {
  themeBlend = amount;
  root.style.setProperty('--theme-mix', (amount * 100).toFixed(3) + '%');
  themeMeta.content = mixColor('#0b0d16', '#f7f5ef', amount);
  if (ambientFrame === null) { drawStillAmbient(); drawStillDust(); }
  drawHistogram();
  player.paintTheme();
}

function applyTheme() {
  const current = explicitTheme === 'light' || explicitTheme === 'dark'
    ? explicitTheme : systemTheme.matches ? 'dark' : 'light';
  root.dataset.theme = current;
  const next = current === 'dark' ? 'light' : 'dark';
  theme.setAttribute('aria-label', 'Switch to ' + next + ' theme');
  theme.title = 'Switch to ' + next + ' theme';
  if (themeFrame !== null) cancelAnimationFrame(themeFrame);
  themeFrame = null;
  const to = Number(current === 'light');
  if (themeBlend === null || reducedMotion.matches || themeBlend === to) {
    paintTheme(to);
    return;
  }
  const from = themeBlend;
  const started = performance.now();
  const tick = now => {
    const elapsed = clamp((now - started) / 560, 0, 1);
    paintTheme(lerp(from, to, smooth(elapsed)));
    themeFrame = elapsed < 1 ? requestAnimationFrame(tick) : null;
  };
  themeFrame = requestAnimationFrame(tick);
}

theme.addEventListener('click', () => {
  explicitTheme = lightMode() ? 'dark' : 'light';
  try { localStorage.setItem('glowmit-theme', explicitTheme); } catch {}
  applyTheme();
});
systemTheme.addEventListener('change', applyTheme);
reducedMotion.addEventListener('change', () => { applyTheme(); updateAmbient(); player.render(); });
document.addEventListener('visibilitychange', updateAmbient);

function switchScreen(target) {
  if (currentScreen === 'replay' && target !== 'replay') player.stop();
  ribbonPointer = undefined;
  currentScreen = target;
  screens.forEach(screen => { get(screen).hidden = screen !== target; });
  get('ambient').hidden = target === 'replay';
  back.hidden = target === 'home';
  back.setAttribute('aria-label', target === 'replay' ? 'Back to replay range' : 'Back to repository input');
  get('header-repo').hidden = target !== 'replay';
  get('replay-tools').hidden = target !== 'replay';
  root.dataset.screen = target;
  if (target === 'setup') {
    get('setup-title').focus({ preventScroll: true });
    histogram.resize();
  } else if (target === 'home') field.focus({ preventScroll: true });
  updateAmbient();
}

function loadState(status, message) {
  get('loading').hidden = status !== 'loading';
  get('range-section').hidden = status !== 'ready';
  get('load-error').hidden = status !== 'error';
  if (status === 'loading') get('load-stage').textContent = message;
  if (status === 'error') get('load-error-text').textContent = message;
}

function setIdentity(identity, demo) {
  get('setup-repo').textContent = identity;
  get('header-name').textContent = identity;
  get('setup-demo').hidden = !demo;
  get('header-demo').hidden = !demo;
  get('load-demo').hidden = demo;
}

function showError(message) {
  const error = get('input-error');
  error.hidden = !message;
  error.textContent = message;
  field.setAttribute('aria-invalid', String(Boolean(message)));
}

async function prepare(data, signal) {
  if (data.commits.length < 3500) {
    await new Promise(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
    return buildGraph(data);
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker('/graph-worker.js', { type: 'module' });
    const cancel = () => { worker.terminate(); reject(signal.reason); };
    const finish = () => { signal.removeEventListener('abort', cancel); worker.terminate(); };
    signal.addEventListener('abort', cancel, { once: true });
    worker.addEventListener('message', event => {
      finish();
      if (event.data.graph) resolve(event.data.graph);
      else reject(new Error(event.data.error || 'Could not build the commit graph.'));
    });
    worker.addEventListener('error', () => {
      finish();
      reject(new Error('Could not build the commit graph.'));
    });
    worker.postMessage(data);
  });
}

async function historyStream(repo, signal, update) {
  const response = await fetch('/api/history?' + new URLSearchParams({ url: repo.url }), { signal });
  if (!response.ok) {
    let message = 'Could not load the repository. Try again in a moment.';
    try { message = (await response.json()).message || message; } catch {}
    throw new Error(message);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let lineEnd;
      while ((lineEnd = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.message);
        if (event.stage) update(event.stage);
        if (event.data) return event.data;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  throw new Error('The connection dropped. Try again.');
}

function ownRequest() {
  request?.abort();
  request = new AbortController();
  return request;
}

function accept(next) {
  graph = next;
  start = 0;
  end = graph.entries.length - 1;
  if (end < 0) throw new Error('This repository has no history to replay.');
  setIdentity(graph.history.repository.fullName, graph.history.demo);
  rangeStart.max = String(end);
  rangeEnd.max = String(end);
  rangeStart.disabled = end === 0;
  rangeEnd.disabled = end === 0;
  get('range-reset').disabled = end === 0;
  get('activity-note').hidden = !graph.history.partialActivity;
  loadState('ready');
  histogram.resize();
  updateRange();
}

async function loadRepository(repo) {
  const controller = ownRequest();
  repository = repo;
  graph = undefined;
  histogramData = undefined;
  setIdentity(repo.fullName, false);
  loadState('loading', 'Checking repository');
  switchScreen('setup');
  try {
    const data = await historyStream(repo, controller.signal, stage => {
      if (!controller.signal.aborted) loadState('loading', stage);
    });
    controller.signal.throwIfAborted();
    loadState('loading', 'Building the commit graph');
    const next = await prepare(data, controller.signal);
    controller.signal.throwIfAborted();
    accept(next);
  } catch (error) {
    if (!controller.signal.aborted) loadState('error', error.message || 'Try again.');
  }
}

function loadDemo() {
  ownRequest();
  switchScreen('setup');
  accept(buildGraph(demoHistory()));
}

function activityColumns(bins) {
  if (histogramData?.graph === graph && histogramData.bins === bins) return histogramData;
  const entries = graph.entries;
  const day = 86_400_000;
  const dailyCommits = new Map();
  for (const commit of graph.nodes) {
    const date = Math.floor(commit.time / day);
    dailyCommits.set(date, (dailyCommits.get(date) ?? 0) + 1);
  }
  // Keep columns aligned with the handles, which select replay order even when Git dates cross.
  const peaks = new Uint32Array(bins);
  for (let index = 0; index < entries.length; index += 1) {
    const bin = Math.round(index / Math.max(1, entries.length - 1) * (bins - 1));
    const count = dailyCommits.get(Math.floor(entries[index].time / day)) ?? 0;
    peaks[bin] = Math.max(peaks[bin], count);
  }
  histogramData = { graph, bins, peaks, maximum: Math.max(...peaks, 1) };
  return histogramData;
}

function drawHistogram() {
  if (!histogram || !graph || currentScreen !== 'setup') return;
  const { context, size: { width, height } } = histogram;
  if (!width || !height) return;
  const bins = Math.min(graph.entries.length, Math.max(2, Math.floor(width / 5.5)));
  const { peaks, maximum } = activityColumns(bins);
  const gutter = 10;
  const span = width - gutter * 2;
  const distance = span / Math.max(1, bins - 1);
  const barWidth = Math.min(7, distance * .61);
  const divisor = Math.max(1, graph.entries.length - 1);
  const left = gutter + start / divisor * span - barWidth / 2;
  const right = gutter + end / divisor * span + barWidth / 2;
  const amount = themeLightness();
  const spectrum = context.createLinearGradient(gutter, 0, width - gutter, 0);
  spectrum.addColorStop(0, mixColor('#82dad5', '#136a74', amount));
  spectrum.addColorStop(.50, mixColor('#a6a3eb', '#6564a4', amount));
  spectrum.addColorStop(1, mixColor('#e5b3d2', '#9a4d7b', amount));
  const columns = new Path2D();
  const baseline = height - 8;
  for (let bin = 0; bin < bins; bin += 1) {
    if (!peaks[bin]) continue;
    const barHeight = peaks[bin] / maximum * (baseline - 5);
    columns.roundRect(gutter + bin * distance - barWidth / 2, baseline - barHeight,
      barWidth, barHeight, Math.min(barWidth / 2, barHeight / 2, 1.3));
  }
  context.clearRect(0, 0, width, height);
  context.save();
  context.fillStyle = mixColor('#525761', '#beb9ba', amount);
  context.fill(columns);
  context.beginPath();
  context.rect(left, 0, right - left, height);
  context.clip();
  context.fillStyle = spectrum;
  context.fill(columns);
  context.restore();
}

function updateRange() {
  if (!graph) return;
  const a = graph.entries[start];
  const b = graph.entries[end];
  const count = graph.commitCounts[end + 1] - graph.commitCounts[start];
  const events = end - start + 1 - count;
  rangeStart.value = String(start);
  rangeEnd.value = String(end);
  rangeStart.setAttribute('aria-valuetext', fullDate(a.time) + ' · ' + label(a));
  rangeEnd.setAttribute('aria-valuetext', fullDate(b.time) + ' · ' + label(b));
  get('start-date').textContent = dateOnly(a.time);
  get('end-date').textContent = dateOnly(b.time);
  get('start-message').textContent = a.message || label(a);
  get('end-message').textContent = b.message || label(b);
  const divisor = Math.max(1, graph.entries.length - 1);
  get('range-fill').style.left = start / divisor * 100 + '%';
  get('range-fill').style.right = (1 - end / divisor) * 100 + '%';
  get('range-count').textContent = formatNumber(count) + (count === 1 ? ' commit' : ' commits') +
    (events ? ' · ' + formatNumber(events) + (events === 1 ? ' event' : ' events') : '');
  drawHistogram();
}

function updateHandle(name, position) {
  if (name === 'start') start = Math.min(position, end);
  else end = Math.max(position, start);
  updateRange();
}

get('repository-form').addEventListener('submit', event => {
  event.preventDefault();
  const repo = parseRepository(field.value);
  if (!repo) {
    showError(field.value.trim() ? 'Enter a link to a public GitHub repository.' : 'Paste a repository link to continue.');
    field.focus();
    return;
  }
  showError('');
  if (graph && !graph.history.demo && graph.history.repository.fullName.toLowerCase() === repo.fullName.toLowerCase()) {
    setIdentity(repo.fullName, false);
    loadState('ready');
    switchScreen('setup');
    updateRange();
    return;
  }
  loadRepository(repo);
});
field.addEventListener('input', () => showError(''));
get('retry').addEventListener('click', () => repository && loadRepository(repository));
get('load-demo').addEventListener('click', loadDemo);
get('range-reset').addEventListener('click', () => {
  start = 0;
  end = graph.entries.length - 1;
  updateRange();
});
rangeStart.addEventListener('input', () => updateHandle('start', Number(rangeStart.value)));
rangeEnd.addEventListener('input', () => updateHandle('end', Number(rangeEnd.value)));
get('range-control').addEventListener('pointerdown', event => {
  if (!graph || graph.entries.length <= 1 || event.target === rangeStart || event.target === rangeEnd || event.button !== 0) return;
  const rect = event.currentTarget.getBoundingClientRect();
  const fraction = clamp((event.clientX - rect.left - 10) / Math.max(1, rect.width - 20), 0, 1);
  const position = Math.round(fraction * (graph.entries.length - 1));
  const nearerStart = Math.abs(position - start) < Math.abs(position - end) ||
    (start === end && position < start);
  const handle = nearerStart ? rangeStart : rangeEnd;
  handle.focus({ preventScroll: true });
  updateHandle(nearerStart ? 'start' : 'end', position);
});

back.addEventListener('click', () => {
  if (currentScreen === 'replay') {
    switchScreen('setup');
    loadState('ready');
    updateRange();
  } else {
    request?.abort();
    switchScreen('home');
  }
});
get('start-replay').addEventListener('click', () => {
  if (!graph) return;
  switchScreen('replay');
  player.start(graph, start, end);
});

applyTheme();
updateAmbient();
if (new URLSearchParams(location.search).get('demo') === '1') loadDemo();
