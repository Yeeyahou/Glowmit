import { label, makeSelection, pointInTime } from './graph.js';
import { fillAuthorGroup } from './authors.js';
import { canvasSurface, drawReplay, drawTimeline, framingScale } from './light.js';
import { avatar, fullDate, get, icon, setIcon } from './ui.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const rates = [1, 2, 4, .5];

export function createPlayer({ themeLightness, reducedMotion }) {
  const canvas = get('replay-canvas');
  const playButton = get('play');
  const timeline = get('timeline');
  const moment = get('moment');
  const badges = get('event-badges');
  const details = get('details');
  const detailList = get('details-list');
  const view = { scale: null, follow: true, left: 0 };
  const markers = new Map();
  const authorAttempts = new WeakMap();
  let graph;
  let selection;
  let drawn;
  let pose;
  let progress = 0;
  let speed = 0;
  let frame = null;
  let playing = false;
  let lastTime = 0;
  let selected;
  let authorSession;
  let lastUiEntry;
  let gesture;
  let dragSeek = false;
  let resumeAfterSeek = false;
  const surface = canvasSurface(canvas, () => {
    if (!selection) return;
    if (view.follow) view.scale = null;
    render();
  });
  let timelineSurface;
  timelineSurface = canvasSurface(get('timeline-canvas'), renderTimeline);

  function updateFollow() {
    get('follow').setAttribute('aria-pressed', String(view.follow));
  }

  function renderTimeline() {
    if (!selection || !timelineSurface) return;
    drawTimeline(timelineSurface, progress, {
      lightness: themeLightness(), motion: !reducedMotion(), time: progress * selection.seconds
    });
  }

  function render(elapsed = 0) {
    if (!selection) return;
    pose = pointInTime(graph, selection, progress);
    const { width, height } = surface.size;
    if (view.follow) {
      const target = framingScale(graph, selection, pose, width, height);
      if (view.scale === null || reducedMotion()) view.scale = target;
      else view.scale += (target - view.scale) * (1 - Math.exp(-Math.min(elapsed, 75) / 180));
    }
    drawn = drawReplay(surface, graph, selection, pose, view, {
      progress, lightness: themeLightness(), motion: !reducedMotion(), selected
    });
    const entry = pose.entry;
    if (entry !== lastUiEntry) {
      lastUiEntry = entry;
      moment.textContent = fullDate(entry.time);
      timeline.setAttribute('aria-valuetext', fullDate(entry.time) + ' · ' + label(entry));
    }
    timeline.value = String(Math.round(progress * 10_000));
    renderTimeline();
    if (!drawn) return;
    const { center } = drawn;
    const inView = center.x >= 0 && center.x <= width && center.y >= 52 && center.y <= height - 30;
    moment.hidden = !inView;
    if (inView) {
      const half = moment.offsetWidth / 2;
      const left = clamp(center.x - half, 10, Math.max(10, width - half * 2 - 10));
      const above = (entry.lane ?? entry.node?.lane ?? 0) <= 0;
      moment.style.transform = 'translate(' + left + 'px, ' + Math.max(57, center.y - (above ? 71 : 36)) + 'px)';
    }
    updateBadges(entry, width, height);
  }

  function nearby(entry) {
    const node = entry.parents ? entry : entry.node;
    const items = [entry];
    if (node && node !== entry && node.index >= selection.start && node.index <= pose.entry.index) items.push(node);
    const extras = node ? graph.byAnchor.get(node.id) ?? [] : [];
    for (const related of extras) {
      if (related !== entry && related.index >= selection.start && related.index <= pose.entry.index &&
          Math.abs(related.index - entry.index) <= 3) items.push(related);
    }
    return items;
  }

  function badgeIdentity(node, entry) {
    const who = entry.login ? '@' + entry.login : entry.name;
    const name = [who, label(entry)].filter(Boolean).join(' · ');
    node.title = name;
    node.setAttribute('aria-label', (entry.url ? 'Open on GitHub: ' : 'Inspect ') + name);
    node.replaceChildren(avatar(entry));
  }

  function badge(entry) {
    const node = document.createElement(entry.url ? 'a' : 'button');
    node.className = 'event-badge';
    badgeIdentity(node, entry);
    if (node.tagName === 'A') {
      node.href = entry.url;
      node.target = '_blank';
      node.rel = 'noopener noreferrer';
      node.addEventListener('click', () => setPlaying(false));
    } else {
      node.type = 'button';
      node.addEventListener('click', () => openDetails(entry));
    }
    node.addEventListener('focus', () => setPlaying(false));
    return node;
  }

  function updateBadges(entry, width, height) {
    const current = { ...drawn.map(entry), entry };
    const candidates = [current, ...drawn.hit.slice().reverse()];
    const placed = [];
    const visible = new Set();
    for (const point of candidates) {
      const item = point.entry;
      if (visible.has(item.id) || point.x < -2 || point.x > width + 2) continue;
      const recent = item === entry;
      const below = (item.lane ?? item.node?.lane ?? -1) > 0;
      const size = recent ? 35 : 27;
      const x = clamp(point.x - 1, 3, width - size - 3);
      const y = below ? point.y + 10 : point.y - size - 10;
      if (y < 55 || y + size > height - 43) continue;
      if (!recent && placed.some(previous => x < previous.x + previous.size + 4 && x + size + 4 > previous.x &&
          y < previous.y + previous.size + 3 && y + size + 3 > previous.y)) continue;
      if (placed.length >= 75) break;
      placed.push({ x, y, size });
      visible.add(item.id);

      const version = (item.login ?? '') + '|' + (item.avatar ?? '');
      let marker = markers.get(item.id);
      if (!marker) {
        const node = badge(item);
        badges.append(node);
        marker = { node, version };
        markers.set(item.id, marker);
      } else if (marker.version !== version) {
        badgeIdentity(marker.node, item);
        marker.version = version;
      }
      marker.node.classList.toggle('is-below', below);
      marker.node.setAttribute('aria-current', String(recent));
      marker.node.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
      if (!item.avatar) void loadAuthor(item, true);
    }
    for (const [id, { node }] of markers) {
      if (visible.has(id) || node === document.activeElement) continue;
      node.remove();
      markers.delete(id);
    }
  }

  function appendLink(container, url, title) {
    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(title, icon('external'));
    container.append(link);
  }

  function showDetails(entry) {
    detailList.replaceChildren();
    for (const item of nearby(entry)) {
      const card = document.createElement('article');
      card.className = 'detail-item';
      const who = document.createElement('div');
      who.className = 'detail-who';
      const name = item.login ? '@' + item.login : item.name;
      who.append(avatar(item), [label(item), name].filter(Boolean).join(' · '));
      const time = document.createElement('time');
      time.dateTime = new Date(item.time).toISOString();
      time.textContent = fullDate(item.time);
      card.append(who, time);
      if (item.message || item.ref) {
        const message = document.createElement('p');
        message.textContent = item.message || item.ref;
        card.append(message);
      }
      if (item.parents || item.ref && item.message) {
        const reference = document.createElement('small');
        reference.textContent = item.parents ? item.id.slice(0, 8) : item.ref;
        card.append(reference);
      }
      if (item.authored && item.authored !== item.time) {
        const authored = document.createElement('small');
        authored.textContent = 'Authored · ' + fullDate(item.authored);
        card.append(authored);
      }
      const links = document.createElement('div');
      links.className = 'detail-links';
      appendLink(links, item.url, item.parents ? 'View commit on GitHub' : item.number ? 'View PR on GitHub' : 'View on GitHub');
      appendLink(links, item.commitUrl, 'View merge commit');
      if (item.type === 'branch' && graph.history.branches.some(branch =>
        branch.name === item.ref && branch.id === item.anchor)) {
        appendLink(links, graph.history.repository.url && graph.history.repository.url + '/tree/' +
          item.ref.split('/').map(encodeURIComponent).join('/'), 'View current branch');
      }
      if (item.url || item.commitUrl) card.append(links);
      detailList.append(card);
    }
  }

  function openDetails(entry) {
    if (!entry) return;
    setPlaying(false);
    selected = entry;
    details.hidden = false;
    showDetails(entry);
    get('close-details').focus({ preventScroll: true });
    render();
    void loadAuthor(entry);
  }

  async function loadAuthor(entry, automatic = false) {
    if (!entry.parents || entry.avatar || graph.history.demo || !authorSession) return;
    const state = authorSession;
    const groupKey = entry.authorKey || entry.id;
    if (state.pending.has(groupKey)) return;
    const attempted = automatic ? state.tried.auto : state.tried.explicit;
    const attempt = automatic ? groupKey : entry.id;
    if (attempted.has(attempt)) return;
    if (automatic && (!entry.authorKey || state.tried.auto.size >= 16 || state.pending.size >= 2)) return;
    attempted.add(attempt);
    state.pending.add(groupKey);
    const params = new URLSearchParams({ url: graph.history.repository.url, sha: entry.id });
    const signal = state.controller.signal;
    try {
      const response = await fetch('/api/author?' + params, { signal });
      if (!response.ok) return;
      const author = await response.json();
      if (signal.aborted || !author.login) return;
      Object.assign(entry, author);
      const group = graph.authorGroups.get(entry.authorKey);
      if (group) fillAuthorGroup(group);
      if (selected && !details.hidden) showDetails(selected);
      if (frame === null) render();
    } catch {
      if (signal.aborted) attempted.delete(attempt);
    } finally {
      state.pending.delete(groupKey);
    }
  }

  function closeDetails(returnFocus = false) {
    selected = null;
    details.hidden = true;
    if (returnFocus) get('current-event').focus({ preventScroll: true });
  }

  function tick(time) {
    frame = null;
    if (!playing || !selection || document.hidden) return;
    const elapsed = lastTime ? time - lastTime : 0;
    progress = Math.min(1, progress + elapsed * rates[speed] / (1000 * selection.seconds));
    lastTime = time;
    render(elapsed);
    if (progress < 1) frame = requestAnimationFrame(tick);
    else setPlaying(false);
  }

  function setPlaying(value) {
    if (!selection) return;
    playing = value;
    if (!value && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    if (value && frame === null && !document.hidden) {
      lastTime = 0;
      frame = requestAnimationFrame(tick);
    }
    const title = value ? 'Pause' : progress >= 1 ? 'Replay' : 'Play';
    playButton.setAttribute('aria-label', title);
    playButton.title = title;
    setIcon(playButton, value ? 'pause' : progress >= 1 ? 'replay' : 'play');
  }

  function toggle() {
    if (!selection) return;
    if (!playing && progress >= 1) {
      progress = 0;
      if (view.follow) view.scale = null;
      render();
    }
    if (!playing) closeDetails();
    setPlaying(!playing);
  }

  function seek(next) {
    progress = clamp(next, 0, 1);
    closeDetails();
    if (view.follow) view.scale = null;
    render();
    if (!playing) setPlaying(false);
  }

  function zoom(factor, anchor) {
    if (!drawn) return;
    const next = clamp(drawn.scale * factor, .08, 4.2);
    if (next === drawn.scale) return;
    const x = anchor ?? surface.size.width * .5;
    view.left = drawn.anchorX + x / drawn.scale - x / next;
    view.scale = next;
    view.follow = false;
    updateFollow();
    render();
  }

  playButton.addEventListener('click', toggle);
  get('speed').addEventListener('click', () => {
    speed = (speed + 1) % rates.length;
    get('speed').textContent = rates[speed] + '×';
    get('speed').setAttribute('aria-label', 'Playback speed: ' + rates[speed] + '×');
  });
  get('current-event').addEventListener('click', () => openDetails(pose?.entry));
  get('close-details').addEventListener('click', () => { closeDetails(true); render(); });
  get('zoom-in').addEventListener('click', () => zoom(1.32));
  get('zoom-out').addEventListener('click', () => zoom(1 / 1.32));
  get('follow').addEventListener('click', () => {
    view.follow = true;
    view.scale = null;
    updateFollow();
    render();
  });
  get('fullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen?.();
    } catch { /* Fullscreen can be disabled by the browser host. */ }
  });
  get('fullscreen').hidden = !document.fullscreenEnabled;
  document.addEventListener('fullscreenchange', () => {
    get('fullscreen').setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen');
  });

  timeline.addEventListener('pointerdown', () => {
    dragSeek = true;
    resumeAfterSeek = playing;
    setPlaying(false);
  });
  function endSeek() {
    if (!dragSeek) return;
    dragSeek = false;
    if (resumeAfterSeek && progress < 1) setPlaying(true);
  }
  window.addEventListener('pointerup', endSeek);
  window.addEventListener('pointercancel', endSeek);
  timeline.addEventListener('input', () => seek(Number(timeline.value) / 10_000));
  timeline.addEventListener('keydown', event => {
    if (!selection || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setPlaying(false);
    const forward = ['ArrowRight', 'ArrowUp'].includes(event.key);
    const index = event.key === 'Home' ? selection.start : event.key === 'End' ? selection.end :
      clamp(pose.entry.index + (forward ? 1 : -1), selection.start, selection.end);
    seek((graph.entries[index].clock - selection.first.clock) / (selection.units || 1));
  });

  canvas.addEventListener('pointerdown', event => {
    if (!drawn || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    gesture = { x: event.clientX, y: event.clientY, left: drawn.anchorX, scale: drawn.scale, moved: false, pan: false };
  });
  canvas.addEventListener('pointermove', event => {
    if (!gesture) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 5) return;
    gesture.moved = true;
    if (!gesture.pan && Math.abs(dx) < 5) return;
    gesture.pan = true;
    view.follow = false;
    view.scale = gesture.scale;
    view.left = gesture.left - dx / view.scale;
    updateFollow();
    render();
  });
  canvas.addEventListener('pointerup', event => {
    if (gesture && !gesture.moved && drawn) {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      let target;
      let radius = event.pointerType === 'touch' ? 21 : 13;
      for (const point of drawn.hit) {
        const distance = Math.hypot(point.x - x, point.y - y);
        if (distance < radius) { target = point.entry; radius = distance; }
      }
      if (target) openDetails(target);
    }
    gesture = null;
  });
  canvas.addEventListener('pointercancel', () => { gesture = null; });
  canvas.addEventListener('wheel', event => {
    if (!drawn) return;
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * .002), event.offsetX);
  }, { passive: false });

  document.addEventListener('keydown', event => {
    if (!selection || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input, button, a, textarea, [contenteditable]')) return;
    if (event.code === 'Space') { event.preventDefault(); toggle(); }
  });
  document.addEventListener('keydown', event => {
    if (selection && event.key === 'Escape' && !details.hidden) { closeDetails(true); render(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!selection || !playing) return;
    if (document.hidden && frame !== null) { cancelAnimationFrame(frame); frame = null; }
    else if (!document.hidden) setPlaying(true);
  });

  return {
    start(nextGraph, start, end) {
      graph = nextGraph;
      const names = graph.primaryBranches.map(branch => branch.name).filter(Boolean);
      canvas.setAttribute('aria-label', 'Light traces of commits and branches' +
        (names.length ? ' · Primary ' + (names.length === 1 ? 'branch: ' : 'branches: ') + names.join(', ') : ''));
      if (!authorAttempts.has(graph)) authorAttempts.set(graph, { auto: new Set(), explicit: new Set() });
      authorSession = { controller: new AbortController(), pending: new Set(), tried: authorAttempts.get(graph) };
      selection = makeSelection(graph, start, end);
      closeDetails();
      speed = 0;
      get('speed').textContent = '1×';
      get('speed').setAttribute('aria-label', 'Playback speed: 1×');
      timeline.disabled = start === end;
      lastUiEntry = undefined;
      progress = 0;
      view.follow = true;
      view.scale = null;
      updateFollow();
      surface.resize();
      timelineSurface.resize();
      render();
      setPlaying(!reducedMotion());
      timeline.focus({ preventScroll: true, focusVisible: false });
    },
    stop() {
      setPlaying(false);
      closeDetails();
      authorSession?.controller.abort();
      authorSession = null;
      badges.replaceChildren();
      markers.clear();
      selection = null;
      drawn = null;
    },
    render,
    paintTheme() {
      if (frame === null) render();
    }
  };
}
