import { advanceReplay, label, makeSelection, pointInTime } from './graph.js';
import { fillAuthorGroup } from './authors.js';
import { canvasSurface, drawReplay, drawTimeline, framingScale } from './light.js';
import { lerp, smooth } from './glow.js';
import { createRankingDrawer } from './ranking.js';
import { avatar, formatNumber, fullDate, get, icon, setIcon } from './ui.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const rates = [1, 2, 4, .5];
const overlaps = (a, b) => a.left < b.right + 4 && a.right + 4 > b.left &&
  a.top < b.bottom + 3 && a.bottom + 3 > b.top;

export function createPlayer({ themeLightness, reducedMotion }) {
  const canvas = get('replay-canvas');
  const playButton = get('play');
  const timeline = get('timeline');
  const timelineContainer = timeline.parentElement;
  const moment = get('moment');
  const count = get('replay-count');
  const branchTooltip = get('branch-tooltip');
  const badges = get('event-badges');
  const details = get('details');
  const detailList = get('details-list');
  const ranking = createRankingDrawer();
  const view = { scale: null, cursorX: null, follow: true, left: 0 };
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
  let visualTime = 0;
  let selected;
  let authorSession;
  let lastUiEntry;
  let momentWidth = 0;
  let lastTimelinePaint = -Infinity;
  let framingX;
  let framingTarget;
  let gesture;
  let pointer;
  let dragSeek = false;
  let resumeAfterSeek = false;
  let scrubHover = false;
  let scrubPointer;
  let scrubFrame = null;
  let scrubFrom = 0;
  let scrubTo = 0;
  let scrubStarted = -Infinity;
  const surface = canvasSurface(canvas, () => {
    if (!selection) return;
    momentWidth = 0;
    if (view.follow) resetFraming();
    render();
  }, { bloom: true });
  let timelineSurface;
  timelineSurface = canvasSurface(get('timeline-canvas'), renderTimeline);

  function updateFollow() {
    get('follow').setAttribute('aria-pressed', String(view.follow));
  }

  function scrubReveal(now) {
    return reducedMotion() ? scrubTo : lerp(scrubFrom, scrubTo, smooth(clamp((now - scrubStarted) / 235, 0, 1)));
  }

  function renderTimeline(now = performance.now()) {
    if (!selection || !timelineSurface) return;
    drawTimeline(timelineSurface, progress, {
      lightness: themeLightness(), motion: !reducedMotion(), time: visualTime,
      reveal: scrubReveal(now), pointerX: scrubPointer
    });
  }

  function requestScrubPaint() {
    if (scrubFrame !== null) return;
    scrubFrame = requestAnimationFrame(now => {
      scrubFrame = null;
      if (!selection) return;
      if (now !== lastTimelinePaint) {
        renderTimeline(now);
        lastTimelinePaint = now;
      }
      if (!reducedMotion() && now < scrubStarted + 235) requestScrubPaint();
    });
  }

  function updateScrubber() {
    if (!selection) return;
    const open = Number(scrubHover || dragSeek || timeline.matches(':focus-visible'));
    if (open !== scrubTo) {
      const now = performance.now();
      scrubFrom = scrubReveal(now);
      scrubTo = open;
      scrubStarted = now;
    }
    requestScrubPaint();
  }

  function resetFraming() {
    view.scale = null;
    view.cursorX = null;
    framingX = undefined;
  }

  function updateFraming(elapsed = 0) {
    const { width, height } = surface.size;
    if (framingX === undefined || Math.abs(pose.x - framingX) * view.scale >= 20) {
      framingTarget = framingScale(graph, selection, pose, width, height);
      framingX = pose.x;
    }
    if (view.scale === null || reducedMotion()) {
      view.scale = framingTarget;
      return;
    }
    const change = (framingTarget - view.scale) * (1 - Math.exp(-elapsed / 285));
    const limit = view.scale * elapsed * .00024;
    view.scale += clamp(change, -limit, limit);
  }

  function render(frameTime) {
    if (!selection) return;
    pose = pointInTime(graph, selection, progress);
    const { width, height } = surface.size;
    if (view.follow && view.scale === null) updateFraming();
    drawn = drawReplay(surface, graph, selection, pose, view, {
      progress, lightness: themeLightness(), motion: !reducedMotion(), selected, visualTime
    });
    const entry = pose.entry;
    const arriving = frameTime !== undefined && !reducedMotion() && lastUiEntry && entry.index > lastUiEntry.index;
    if (entry !== lastUiEntry) {
      lastUiEntry = entry;
      const date = fullDate(entry.time);
      const before = graph.commitCounts[selection.start];
      const current = formatNumber(graph.commitCounts[entry.index + 1] - before);
      const total = formatNumber(graph.commitCounts[selection.end + 1] - before);
      const position = current + ' / ' + total;
      moment.textContent = date;
      if (count.textContent !== position) count.textContent = position;
      timeline.setAttribute('aria-valuetext', date + ' · ' + label(entry) + ' · ' + current + ' of ' + total + ' commits');
      ranking.update(entry.index);
      momentWidth = 0;
    }
    const timelineValue = String(Math.round(progress * 10_000));
    if (timeline.value !== timelineValue) timeline.value = timelineValue;
    if (frameTime === undefined || frameTime - lastTimelinePaint >= 32) {
      renderTimeline(frameTime);
      lastTimelinePaint = frameTime ?? -Infinity;
    }
    if (!drawn) return;
    const { center } = drawn;
    if (view.follow) view.cursorX ??= center.x;
    const inView = center.x >= 0 && center.x <= width && center.y >= 52 && center.y <= height - 30;
    if (moment.hidden === inView) moment.hidden = !inView;
    if (inView) {
      momentWidth ||= moment.offsetWidth;
      const half = momentWidth / 2;
      const left = clamp(center.x - half, 10, Math.max(10, width - half * 2 - 10));
      const above = (entry.lane ?? entry.node?.lane ?? 0) <= 0;
      moment.style.transform = 'translate(' + left + 'px, ' + Math.max(57, center.y - (above ? 71 : 36)) + 'px)';
    }
    updateBadges(entry, width, height, arriving);
    updateBranchTooltip();
  }

  function updateBranchTooltip() {
    let hovered;
    let nearest = Infinity;
    if (pointer && !gesture && drawn) {
      for (const head of drawn.headHits) {
        const distance = Math.hypot(head.x - pointer.x, head.y - pointer.y);
        if (distance <= head.radius && distance < nearest) {
          hovered = head;
          nearest = distance;
        }
      }
    }
    if (branchTooltip.hidden === Boolean(hovered)) branchTooltip.hidden = !hovered;
    if (!hovered) return;
    const title = hovered.branchName || 'Branch name unavailable';
    if (branchTooltip.textContent !== title) branchTooltip.textContent = title;
    const { width, height } = surface.size;
    const labelWidth = branchTooltip.offsetWidth;
    const labelHeight = branchTooltip.offsetHeight;
    const gap = 16;
    const onRight = hovered.x + gap + labelWidth <= width - 8;
    const x = clamp(onRight ? hovered.x + gap : hovered.x - gap - labelWidth, 8, Math.max(8, width - labelWidth - 8));
    const y = clamp(hovered.y - labelHeight / 2, 8, Math.max(8, height - labelHeight - 8));
    branchTooltip.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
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
    const name = [who, label(entry), entry.parents && entry.message].filter(Boolean).join(' · ');
    node.title = name;
    node.setAttribute('aria-label', (entry.url ? 'Open on GitHub: ' : 'Inspect ') + name);
    const image = avatar(entry);
    if (node.firstElementChild) node.firstElementChild.replaceWith(image);
    else node.append(image);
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

  function updateBadges(entry, width, height, arriving) {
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
      const box = { left: x, right: x + size, top: y, bottom: y + size };
      if (!recent && placed.some(previous => overlaps(box, previous))) continue;
      if (visible.size >= 75) break;
      placed.push(box);
      visible.add(item.id);

      const message = item.parents && item.message?.trim();
      const preferred = message ? Math.min(recent ? 156 : 118, width * .32, message.length * 7.5) : 0;
      const rightSpace = width - (x + size) - 10;
      const leftSide = rightSpace < preferred && x - 10 > rightSpace;
      const room = leftSide ? x - 10 : rightSpace;
      let messageWidth = Math.floor(Math.min(preferred, room));
      if (messageWidth >= 18) {
        const labelX = leftSide ? x - messageWidth - 7 : x + size + 7;
        const labelY = y + size * .5 - 8;
        const textBox = { left: labelX, right: labelX + messageWidth, top: labelY, bottom: labelY + 16 };
        if (placed.some(previous => previous !== box && overlaps(textBox, previous))) messageWidth = 0;
        else placed.push(textBox);
      }

      const version = (item.login ?? '') + '|' + (item.avatar ?? '');
      let marker = markers.get(item.id);
      if (!marker) {
        const node = badge(item);
        badges.append(node);
        let caption;
        if (message) {
          caption = document.createElement('i');
          caption.className = 'commit-message';
          caption.textContent = message;
          caption.setAttribute('aria-hidden', 'true');
          node.append(caption);
        }
        marker = { node, version, caption };
        markers.set(item.id, marker);
      } else if (marker.version !== version) {
        badgeIdentity(marker.node, item);
        marker.version = version;
      }
      if (marker.below !== below) {
        marker.node.classList.toggle('is-below', below);
        marker.below = below;
      }
      if (marker.recent !== recent) {
        marker.node.setAttribute('aria-current', String(recent));
        marker.node.toggleAttribute('data-arrival', Boolean(recent && arriving && item.parents));
        marker.recent = recent;
      }
      if (marker.caption && (marker.messageWidth !== messageWidth || marker.leftSide !== leftSide)) {
        marker.caption.hidden = messageWidth < 18;
        marker.node.style.setProperty('--message-width', messageWidth + 'px');
        marker.node.classList.toggle('is-label-left', leftSide);
        marker.messageWidth = messageWidth;
        marker.leftSide = leftSide;
      }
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
      ranking.refreshAuthors();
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
    visualTime += Math.min(elapsed, 50) / 1000;
    if (view.follow && pose) updateFraming(Math.min(elapsed, 50));
    const scale = view.scale ?? 1;
    const previous = progress;
    progress = advanceReplay(selection, progress, elapsed, scale, rates[speed]);
    if (view.follow && view.cursorX !== null) {
      const travel = (progress - previous) * selection.distance * scale;
      view.cursorX = Math.min(surface.size.width * .63, view.cursorX + travel);
    }
    lastTime = time;
    render(time);
    if (progress < 1) frame = requestAnimationFrame(tick);
    else {
      renderTimeline();
      setPlaying(false);
    }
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
      visualTime = 0;
      if (view.follow) resetFraming();
      render();
    }
    if (!playing) closeDetails();
    setPlaying(!playing);
  }

  function seek(next) {
    progress = clamp(next, 0, 1);
    visualTime = progress * selection.seconds;
    closeDetails();
    if (view.follow) resetFraming();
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
    resetFraming();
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

  for (const button of document.querySelectorAll('.app-header .round-button, #replay .round-button, .theme-button')) {
    button.addEventListener('pointermove', event => {
      if (!selection || event.pointerType === 'touch') return;
      button.style.setProperty('--glint-x', event.offsetX + 'px');
      button.style.setProperty('--glint-y', event.offsetY + 'px');
    });
  }

  timelineContainer.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    scrubHover = true;
    scrubPointer = event.clientX;
    updateScrubber();
  });
  timelineContainer.addEventListener('pointerleave', () => {
    scrubHover = false;
    scrubPointer = undefined;
    updateScrubber();
  });
  timeline.addEventListener('focus', updateScrubber);
  timeline.addEventListener('blur', updateScrubber);
  timeline.addEventListener('pointerdown', () => {
    dragSeek = true;
    resumeAfterSeek = playing;
    setPlaying(false);
    updateScrubber();
  });
  function endSeek() {
    if (!dragSeek) return;
    dragSeek = false;
    updateScrubber();
    if (resumeAfterSeek && progress < 1) setPlaying(true);
  }
  window.addEventListener('pointerup', endSeek);
  window.addEventListener('pointercancel', endSeek);
  timeline.addEventListener('input', () => seek(Number(timeline.value) / 10_000));
  timeline.addEventListener('keydown', event => {
    if (!selection || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    updateScrubber();
    setPlaying(false);
    const forward = ['ArrowRight', 'ArrowUp'].includes(event.key);
    const index = event.key === 'Home' ? selection.start : event.key === 'End' ? selection.end :
      clamp(pose.entry.index + (forward ? 1 : -1), selection.start, selection.end);
    seek((graph.entries[index].x - selection.first.x) / (selection.distance || 1));
  });

  canvas.addEventListener('pointerdown', event => {
    if (!drawn || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    gesture = { x: event.clientX, y: event.clientY, left: drawn.anchorX, scale: drawn.scale, moved: false, pan: false };
    branchTooltip.hidden = true;
  });
  canvas.addEventListener('pointermove', event => {
    if (!gesture) {
      if (event.pointerType !== 'touch') pointer = { x: event.offsetX, y: event.offsetY };
      updateBranchTooltip();
      return;
    }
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
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    branchTooltip.hidden = true;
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
  canvas.addEventListener('pointercancel', () => { gesture = null; pointer = null; });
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
      ranking.start(graph, selection);
      closeDetails();
      speed = 0;
      get('speed').textContent = '1×';
      get('speed').setAttribute('aria-label', 'Playback speed: 1×');
      timeline.disabled = start === end;
      lastUiEntry = undefined;
      progress = 0;
      visualTime = 0;
      view.follow = true;
      resetFraming();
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
      ranking.stop();
      dragSeek = false;
      if (scrubFrame !== null) cancelAnimationFrame(scrubFrame);
      scrubFrame = null;
      scrubHover = false;
      scrubPointer = undefined;
      scrubFrom = scrubTo = 0;
      scrubStarted = -Infinity;
      badges.replaceChildren();
      markers.clear();
      pointer = null;
      gesture = null;
      branchTooltip.hidden = true;
      selection = null;
      drawn = null;
    },
    render,
    paintTheme() {
      if (frame === null) render();
    }
  };
}
