/* Scripture Recall — audio-first Bible memorization
   No build step, no dependencies, no server. Runs from GitHub Pages.
   Speech comes from the device's own voice, so there are no per-lesson fees. */

'use strict';

/* ============================== storage ============================== */

/* Small DOM helpers, declared early: loadVoices() can run before the views do. */
const el = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const KEY = 'scriptureRecall.v1';

/* Days until the next review, by step. lessons.json owns this as
   reviewScheduleDays; this is only the fallback when the catalog has not loaded
   or carries something unusable. The master plan's schedule is: later in the
   same session, the next day, three days, a week, two weeks, a month, then
   periodically. A leading 0 is what makes the same-session review happen. */
const DEFAULT_INTERVALS = [0, 1, 3, 7, 14, 30, 60];

const defaultState = () => ({
  verses: {},        // ref -> { ref, text, translation, step, status, lastReviewed, nextReview }
  prayer: [],        // { id, person, request, dateAdded, status, latestUpdate, includeNext }
  completed: {},     // lessonId -> ISO date of last completion
  settings: { voiceURI: '', rate: 0.95, driving: false, showText: true, forceSpeech: false },
});

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    return Object.assign(defaultState(), JSON.parse(raw));
  } catch (e) {
    console.warn('Could not read saved data, starting fresh.', e);
    return defaultState();
  }
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save.', e);
  }
}

/* ============================== dates ============================== */

const today = () => new Date().toISOString().slice(0, 10);

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function prettyDate(iso) {
  if (!iso) return '';
  if (iso === today()) return 'today';
  if (iso === addDays(today(), 1)) return 'tomorrow';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function dueVerses() {
  const t = today();
  return Object.values(state.verses)
    .filter(v => v.nextReview && v.nextReview <= t)
    .sort((a, b) => a.nextReview.localeCompare(b.nextReview));
}

/* ============================== script parser ============================== */
/* Turns the husband-editable Markdown into a list of playable segments.
   [PAUSE: 10s]   -> real silence
   [PRAYER LIST]  -> injects the live prayer register
   [NOTE: ...]    -> production note, never spoken
   > line         -> exact Scripture, read more slowly
   <!-- ... -->   -> ignored                                              */

function parseScript(raw) {
  const text = raw.replace(/<!--[\s\S]*?-->/g, '');
  const lines = text.split(/\r?\n/);
  const meta = {};
  const segments = [];
  let section = 'OPENING';
  let buf = [];
  let kind = 'speech';
  let seenSection = false;

  const flush = () => {
    const t = buf.join(' ').replace(/\s+/g, ' ').trim();
    buf = [];
    if (t) segments.push({ type: kind, section, text: t });
    kind = 'speech';
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) { flush(); continue; }

    if (/^#\s+/.test(line)) { meta.title = line.replace(/^#\s+/, ''); continue; }

    if (/^##\s+/.test(line)) {
      flush();
      section = line.replace(/^##\s+/, '').trim();
      seenSection = true;
      segments.push({ type: 'section', section, text: '' });
      continue;
    }

    if (!seenSection && /^-\s+([^:]+):\s*(.+)$/.test(line)) {
      const m = line.match(/^-\s+([^:]+):\s*(.+)$/);
      meta[m[1].trim().toLowerCase().replace(/\s+/g, '_')] = m[2].trim();
      continue;
    }

    let m = line.match(/^\[PAUSE:\s*(\d+)\s*s\]$/i);
    if (m) { flush(); segments.push({ type: 'silence', section, ms: +m[1] * 1000, text: '' }); continue; }

    if (/^\[PRAYER LIST\]$/i.test(line)) { flush(); segments.push({ type: 'prayerlist', section, text: '' }); continue; }

    if (/^\[NOTE:/i.test(line)) continue;
    if (/^\[.*\]$/.test(line)) continue; // any other bare marker is a production note

    if (/^>\s?/.test(line)) {
      if (kind !== 'scripture') { flush(); kind = 'scripture'; }
      buf.push(line.replace(/^>\s?/, ''));
      continue;
    }

    if (kind === 'scripture') flush();
    buf.push(line);
  }
  flush();

  return { meta, segments };
}

/* ============================== prayer list -> speech ============================== */

function prayerListText() {
  const carry = state.prayer.filter(r =>
    (r.status === 'active' || r.status === 'updated') && r.includeNext !== false);
  const thanks = state.prayer.filter(r => r.status === 'answered' && r.includeNext !== false);

  if (!carry.length && !thanks.length) {
    return 'There are no prayer requests saved on this device yet. When you add one, ' +
      'it will be carried into every lesson from then on, until you say otherwise.';
  }

  const sentence = t => {
    const x = String(t || '').trim();
    return x ? x[0].toUpperCase() + x.slice(1).replace(/\.?$/, '.') : '';
  };

  const parts = [];
  if (carry.length) {
    parts.push('Now the needs we are carrying, and we keep bringing them.');
    for (const r of carry) {
      let s = sentence(r.person);
      if (r.request) s += ' ' + sentence(r.request);
      if (r.latestUpdate) s += ' The latest we know: ' + sentence(r.latestUpdate);
      parts.push(s);
    }
  }
  if (thanks.length) {
    parts.push('And we give thanks.');
    for (const r of thanks) {
      parts.push('For ' + sentence(r.person) + ' ' + sentence(r.latestUpdate || r.request));
    }
  }
  return parts.join(' ');
}

/* ============================== speech engine ============================== */

const synth = window.speechSynthesis;
const speechSupported = !!synth && typeof SpeechSynthesisUtterance !== 'undefined';
let voices = [];

/* macOS and iOS expose novelty and first-generation voices to the browser.
   Defaulting to one of these is what makes the result sound robotic, so they
   are never auto-picked — only chosen deliberately in Settings. */
const JUNK_VOICE = [
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos',
  'good news', 'jester', 'organ', 'superstar', 'trinoids', 'whisper',
  'wobble', 'zarvox', 'fred', 'junior', 'ralph', 'kathy', 'grandma',
  'grandpa', 'deranged', 'hysterical', 'princess', 'bruce', 'agnes',
  'victoria', 'vicki', 'rishi', 'moira', 'tessa', 'karen', 'daniel',
];

/* Best-first, matching the master plan's voice direction: a warm American
   male narrator. Enhanced / Premium downloads outrank everything. */
const PREFERRED_VOICE = ['evan', 'nathan', 'tom', 'alex', 'aaron', 'reed', 'rocko', 'eddy'];

function isJunkVoice(name) {
  const n = String(name).toLowerCase();
  return JUNK_VOICE.some(j => n === j || n.startsWith(j + ' ') || n.startsWith(j + '('));
}

/* Higher is better. Used to sort the Settings list so good voices surface. */
function voiceScore(v) {
  const n = v.name.toLowerCase();
  let score = 0;
  if (/enhanced|premium/.test(n)) score += 100;
  if (/siri/.test(n)) score += 60;
  if (/en[-_]US/i.test(v.lang)) score += 25;
  const rank = PREFERRED_VOICE.findIndex(w => n.startsWith(w));
  if (rank >= 0) score += 40 - rank * 2;
  if (v.localService) score += 5;
  if (isJunkVoice(v.name)) score -= 200;
  return score;
}

function pickBestVoice() {
  const ranked = voices.slice().sort((a, b) => voiceScore(b) - voiceScore(a));
  return ranked[0] || null;
}

function loadVoices() {
  if (!speechSupported) return;
  voices = synth.getVoices().filter(v => /^en/i.test(v.lang));
  voices.sort((a, b) => voiceScore(b) - voiceScore(a));
  const chosen = voices.find(v => v.voiceURI === state.settings.voiceURI);
  if ((!chosen || isJunkVoice(chosen.name)) && voices.length) {
    const best = pickBestVoice();
    if (best) { state.settings.voiceURI = best.voiceURI; save(); }
  }
  renderVoicePicker();
}

if (speechSupported) {
  loadVoices();
  synth.addEventListener('voiceschanged', loadVoices);
}

function currentVoice() {
  return voices.find(v => v.voiceURI === state.settings.voiceURI) || voices[0] || null;
}

/* iOS Safari mangles long utterances, so speak one sentence-sized chunk at a time. */
function chunk(text, max = 180) {
  const sentences = text.match(/[^.!?;:]+[.!?;:]*\s*/g) || [text];
  const pieces = [];
  for (const s of sentences) {
    if (s.length <= max) { pieces.push(s); continue; }
    // One very long sentence: break it at clause boundaries instead.
    let rest = s;
    while (rest.length > max) {
      const win = rest.slice(0, max);
      let cut = Math.max(win.lastIndexOf(', '), win.lastIndexOf(' and '), win.lastIndexOf(' &mdash; '));
      if (cut < max * 0.4) cut = win.lastIndexOf(' ');
      if (cut <= 0) cut = max;
      pieces.push(rest.slice(0, cut + 1));
      rest = rest.slice(cut + 1);
    }
    if (rest.trim()) pieces.push(rest);
  }
  const out = [];
  let cur = '';
  for (const p of pieces) {
    if ((cur + p).length > max && cur) { out.push(cur.trim()); cur = p; }
    else cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/* ============================== player ============================== */

const player = {
  lesson: null,
  segments: [],
  idx: 0,
  chunks: [],
  chunkIdx: 0,
  playing: false,
  timer: null,
  silenceEndsAt: 0,
  silenceLeft: 0,
  wakeLock: null,
  onFinish: null,
  mode: 'speech',     // 'speech' = device reads the script; 'audio' = rendered MP3
  audioEl: null,
  audioFailed: false,
};

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !player.wakeLock) {
      player.wakeLock = await navigator.wakeLock.request('screen');
      player.wakeLock.addEventListener('release', () => { player.wakeLock = null; });
    }
  } catch (e) { /* not supported or denied; fine */ }
}

function releaseWakeLock() {
  if (player.wakeLock) { player.wakeLock.release().catch(() => {}); player.wakeLock = null; }
}

function startLesson(lesson, segments, onFinish) {
  stopPlayback();
  teardownAudio();
  player.lesson = lesson;
  player.audioFailed = false;
  player.mode = (lesson && lesson.audio && !state.settings.forceSpeech) ? 'audio' : 'speech';
  player.segments = segments.filter(s => s.type !== 'section');
  player.sectioned = segments;
  player.idx = 0;
  player.chunkIdx = 0;
  player.onFinish = onFinish || null;
  if (player.mode === 'audio') setupAudio(lesson);
  renderPlayer();
}

/* ---------- rendered-MP3 playback ---------- */

function teardownAudio() {
  if (player.audioEl) {
    player.audioEl.pause();
    player.audioEl.removeAttribute('src');
    player.audioEl.load();
    player.audioEl = null;
  }
}

// A lesson's "audio" field is a bare file name, not a path. The MP3s run about
// 10 MB each, so they are published as GitHub release assets instead of being
// committed: a hundred lessons would be a gigabyte of git history and would
// outgrow what Pages is meant to serve. Try the release first, then a local
// audio/ folder, so a file you have just rendered plays before you upload it.
function audioCandidates(lesson) {
  if (!lesson || !lesson.audio) return [];
  if (/^(https?:)?\/\//i.test(lesson.audio)) return [lesson.audio];
  const file = lesson.audio.replace(/^audio\//, '');
  const urls = [];
  const base = catalog && catalog.audioBase;
  if (base) urls.push(base.replace(/\/*$/, '/') + file);
  urls.push('audio/' + file);
  return urls;
}

function setupAudio(lesson) {
  const urls = audioCandidates(lesson);
  if (!urls.length) {
    player.audioFailed = true;
    player.mode = 'speech';
    return;
  }

  const a = new Audio();
  let source = 0;
  a.preload = 'metadata';
  let last = 0;
  a.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (now - last > 500) { last = now; renderPlayer(); }
  });
  a.addEventListener('loadedmetadata', renderPlayer);
  a.addEventListener('ended', () => {
    player.playing = false;
    releaseWakeLock();
    renderPlayer();
    if (player.onFinish) player.onFinish();
  });
  a.addEventListener('error', () => {
    // Not published yet, or offline: try the next source, and if none is left,
    // fall back to having the device read the script.
    source += 1;
    if (source < urls.length) {
      a.src = urls[source];
      a.load();
      return;
    }
    player.audioFailed = true;
    player.mode = 'speech';
    player.audioEl = null;
    renderPlayer();
  });
  player.audioEl = a;
  a.src = urls[0];
  a.load();
}

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function playPause() {
  if (player.playing) pausePlayback();
  else resumePlayback();
}

function resumePlayback() {
  if (player.mode === 'audio' && player.audioEl) {
    player.playing = true;
    player.audioEl.play().catch(() => { player.playing = false; renderPlayer(); });
    renderPlayer();
    return;
  }
  if (!player.segments.length) return;
  player.playing = true;
  requestWakeLock();
  renderPlayer();
  runSegment();
}

function pausePlayback() {
  player.playing = false;
  if (player.mode === 'audio') {
    if (player.audioEl) player.audioEl.pause();
    releaseWakeLock();
    renderPlayer();
    return;
  }
  if (synth) synth.cancel();
  clearTimeout(player.timer);
  const seg = player.segments[player.idx];
  if (seg && seg.type === 'silence') {
    player.silenceLeft = Math.max(0, player.silenceEndsAt - Date.now());
  }
  releaseWakeLock();
  renderPlayer();
}

function stopPlayback() {
  player.playing = false;
  if (player.audioEl) player.audioEl.pause();
  if (synth) synth.cancel();
  clearTimeout(player.timer);
  player.silenceLeft = 0;
  releaseWakeLock();
}

function segmentText(seg) {
  if (seg.type === 'prayerlist') return prayerListText();
  return seg.text;
}

function runSegment() {
  if (!player.playing) return;

  if (player.idx >= player.segments.length) {
    player.playing = false;
    releaseWakeLock();
    renderPlayer();
    if (player.onFinish) player.onFinish();
    return;
  }

  const seg = player.segments[player.idx];
  renderPlayer();

  if (seg.type === 'silence') {
    const ms = player.silenceLeft || seg.ms;
    player.silenceLeft = 0;
    player.silenceEndsAt = Date.now() + ms;
    tickSilence();
    player.timer = setTimeout(() => { nextSegment(); }, ms);
    return;
  }

  const text = segmentText(seg);
  if (!text) { nextSegment(); return; }

  if (!speechSupported) {
    // No speech on this browser: advance on a reading-paced timer instead.
    player.timer = setTimeout(nextSegment, Math.max(2500, text.length * 55));
    return;
  }

  player.chunks = chunk(text);
  speakFrom(player.chunkIdx);
}

function speakFrom(i) {
  if (!player.playing) return;
  if (i >= player.chunks.length) { player.chunkIdx = 0; nextSegment(); return; }

  player.chunkIdx = i;
  const seg = player.segments[player.idx];
  const u = new SpeechSynthesisUtterance(player.chunks[i]);
  const v = currentVoice();
  if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = (+state.settings.rate || 0.95) * (seg.type === 'scripture' ? 0.88 : 1);
  u.pitch = 0.95;

  let advanced = false;
  const gap = seg.type === 'scripture' ? 320 : 170; // a breath, not a butt-joint
  const go = () => {
    if (advanced) return;
    advanced = true;
    player.timer = setTimeout(() => speakFrom(i + 1), gap);
  };
  u.onend = go;
  u.onerror = go;

  synth.cancel(); // Safari needs a clean queue before each speak
  synth.speak(u);
}

function tickSilence() {
  if (!player.playing) return;
  const seg = player.segments[player.idx];
  if (!seg || seg.type !== 'silence') return;
  const left = Math.ceil(Math.max(0, player.silenceEndsAt - Date.now()) / 1000);
  const el = document.getElementById('silence-count');
  if (el) el.textContent = left + (left === 1 ? ' second' : ' seconds');
  if (left > 0) requestAnimationFrame(() => setTimeout(tickSilence, 250));
}

function nextSegment() {
  player.chunkIdx = 0;
  player.idx++;
  runSegment();
}

function skip(dir) {
  if (player.mode === 'audio' && player.audioEl) {
    player.audioEl.currentTime = Math.max(0, player.audioEl.currentTime + dir * 15);
    renderPlayer();
    return;
  }
  const wasPlaying = player.playing;
  stopPlayback();
  player.chunkIdx = 0;
  player.idx = Math.max(0, Math.min(player.segments.length - 1, player.idx + dir));
  player.playing = wasPlaying;
  if (wasPlaying) { requestWakeLock(); runSegment(); } else renderPlayer();
}

/* ============================== verse scheduling ============================== */

function recordVerse(v, gotIt) {
  const intervals = reviewIntervals();
  const existing = state.verses[v.ref];
  const entry = existing || {
    ref: v.ref, text: v.text, translation: v.translation || 'KJV',
    step: 0, status: 'learning', history: [],
  };
  entry.text = v.text || entry.text;
  // step is the index of the interval to use now. A verse met for the first
  // time is scheduled at step 0 rather than advanced past it, so the first
  // interval is actually used; advancing here would skip it and send a
  // brand-new verse straight to the second one.
  if (existing) {
    entry.step = gotIt
      ? Math.min(entry.step + 1, intervals.length - 1)
      : Math.max(0, entry.step - 1);
  } else if (!gotIt) {
    entry.step = 0;
  }
  entry.status = entry.step === 0 ? 'learning'
    : entry.step >= intervals.length - 2 ? 'mastered' : 'reviewing';
  entry.lastReviewed = today();
  entry.nextReview = addDays(today(), intervals[entry.step]);
  entry.history = (entry.history || []).concat([{ date: today(), gotIt: !!gotIt }]).slice(-20);
  state.verses[v.ref] = entry;
  save();
}

/* ============================== quick review builder ============================== */

function buildReviewSegments(verseList) {
  const segs = [{ type: 'section', section: 'QUICK REVIEW', text: '' }];
  const push = (type, text, ms) => segs.push({ type, section: 'QUICK REVIEW', text: text || '', ms });

  push('speech', 'Quick review. ' + verseList.length +
    (verseList.length === 1 ? ' verse' : ' verses') +
    ' due today. Answer out loud or in your head. Keep your eyes on the road.');

  verseList.forEach((v, i) => {
    push('speech', 'Verse ' + (i + 1) + '. ' + spokenRef(v.ref) + '. What does it say?');
    push('silence', '', 12000);
    push('scripture', v.text);
    push('speech', 'And the reference again.');
    push('silence', '', 5000);
    push('speech', spokenRef(v.ref) + '.');
  });

  push('speech', 'That is the review. Mark how you did, and the next review dates will move on their own.');
  return segs;
}

function spokenRef(ref) {
  return ref
    .replace(/(\d+):(\d+)(?:-(\d+))?/, (m, c, v1, v2) =>
      'chapter ' + c + ', verse' + (v2 ? 's ' + v1 + ' through ' + v2 : ' ' + v1))
    .replace(/^(\d)\s/, '$1 ');
}

/* ============================== app data ============================== */

let catalog = null;
let scriptCache = {};

/* The review schedule lives in lessons.json so it can be changed without
   touching code. Anything missing or malformed falls back to the default
   rather than producing NaN dates. */
function reviewIntervals() {
  const days = catalog && catalog.reviewScheduleDays;
  const usable = Array.isArray(days) && days.length &&
    days.every(n => typeof n === 'number' && isFinite(n) && n >= 0);
  return usable ? days : DEFAULT_INTERVALS;
}

async function boot() {
  try {
    const res = await fetch('lessons.json', { cache: 'no-cache' });
    catalog = await res.json();
  } catch (e) {
    document.getElementById('view').innerHTML =
      '<div class="notice">Could not load <code>lessons.json</code>. ' +
      'If you opened this file directly from Finder, browsers block that read. ' +
      'Run a local server (<code>python3 -m http.server</code>) or use the GitHub Pages link.</div>';
    return;
  }
  renderTabs();
  go('home');
}

async function getScript(lesson) {
  if (scriptCache[lesson.id]) return scriptCache[lesson.id];
  const res = await fetch(lesson.script, { cache: 'no-cache' });
  if (!res.ok) throw new Error('Missing script file: ' + lesson.script);
  const parsed = parseScript(await res.text());
  scriptCache[lesson.id] = parsed;
  return parsed;
}

/* ============================== views ============================== */

let view = 'home';

const TABS = [
  { id: 'home', label: 'Lessons' },
  { id: 'review', label: 'Review' },
  { id: 'verses', label: 'Verses' },
  { id: 'prayer', label: 'Prayer' },
  { id: 'settings', label: 'Settings' },
];

function renderTabs() {
  el('tabs').innerHTML = TABS.map(t => {
    const n = t.id === 'review' ? dueVerses().length : 0;
    return '<button role="tab" aria-selected="' + (view === t.id) + '" data-tab="' + t.id + '">' +
      esc(t.label) + (n ? '<span class="badge">' + n + '</span>' : '') + '</button>';
  }).join('');
  el('tabs').querySelectorAll('button').forEach(b =>
    b.onclick = () => go(b.dataset.tab));
}

function go(where) {
  if (where !== 'player') stopPlayback();
  view = where;
  renderTabs();
  window.scrollTo(0, 0);
  if (where === 'home') renderHome();
  else if (where === 'review') renderReview();
  else if (where === 'verses') renderVerses();
  else if (where === 'prayer') renderPrayer();
  else if (where === 'settings') renderSettings();
  else if (where === 'player') renderPlayer();
}

/* ---------- home ---------- */

function renderHome() {
  const due = dueVerses();
  const carry = state.prayer.filter(r =>
    (r.status === 'active' || r.status === 'updated') && r.includeNext !== false).length;

  let h = '';

  if (due.length) {
    h += '<div class="notice"><strong>' + due.length +
      (due.length === 1 ? ' verse is' : ' verses are') + ' due for review.</strong> ' +
      'Retrieval is what builds memory, not re-listening. ' +
      '<button class="btn primary small" style="margin-top:10px" data-go="review">Start quick review</button></div>';
  }

  h += '<h2 class="section">Lessons</h2>';
  h += catalog.lessons.map(l => {
    const done = state.completed[l.id];
    const ready = l.status === 'ready';
    return '<button class="lesson" data-lesson="' + l.id + '"' + (ready ? '' : ' disabled') + '>' +
      '<span class="num">' + l.number + '</span>' +
      '<span class="meta"><span class="t">' + esc(l.title) + '</span><br>' +
      '<span class="p">' + esc(l.passage) + ' &middot; ' + esc(l.theme) + '</span></span>' +
      '<span class="tag' + (done ? ' done' : '') + '">' +
      (done ? 'Done ' + prettyDate(done) : ready ? 'Ready' : 'Not written') + '</span>' +
      '</button>';
  }).join('');

  h += '<div class="card small muted" style="margin-top:20px">' +
    '<strong>Carrying ' + carry + (carry === 1 ? ' prayer request' : ' prayer requests') + '.</strong> ' +
    'Every lesson reads the active list in its closing prayer. Requests stay active until you ' +
    'change them yourself &mdash; nothing closes on its own.</div>';

  el('view').innerHTML = h;
  el('view').querySelectorAll('[data-lesson]').forEach(b =>
    b.onclick = () => openLesson(b.dataset.lesson));
  el('view').querySelectorAll('[data-go]').forEach(b =>
    b.onclick = () => go(b.dataset.go));
}

/* ---------- player ---------- */

async function openLesson(id) {
  const lesson = catalog.lessons.find(l => l.id === id);
  if (!lesson) return;
  el('view').innerHTML = '<p class="muted">Loading lesson&hellip;</p>';
  view = 'player';
  renderTabs();
  try {
    const { segments } = await getScript(lesson);
    startLesson(lesson, segments, () => finishLesson(lesson));
  } catch (e) {
    el('view').innerHTML = '<div class="notice">' + esc(e.message) +
      '<br><br>Write that file in the <code>scripts/</code> folder and it will show up here.</div>';
  }
}

function startReview() {
  const due = dueVerses();
  if (!due.length) return;
  startLesson({ id: '__review', title: 'Quick Review', passage: due.length + ' verses', reviewList: due },
    buildReviewSegments(due), () => finishReview(due));
}

function renderPlayer() {
  if (view !== 'player') return;
  const l = player.lesson || {};
  const isAudio = player.mode === 'audio' && player.audioEl;

  let h = '';
  h += '<div class="row" style="margin:18px 0 12px">' +
    '<button class="btn ghost small" data-go="home">&larr; Lessons</button>' +
    '<span class="muted small" style="margin-left:auto">' + esc(l.title || '') +
    ' &middot; ' + esc(l.passage || '') + '</span></div>';

  if (player.audioFailed) {
    h += '<div class="notice">The recording for this lesson could not be loaded, so the ' +
      'device will read the script instead.</div>';
  } else if (!isAudio && !speechSupported) {
    h += '<div class="notice">This browser has no built-in speech. The lesson text will advance ' +
      'on a timer so you can still read along. Safari or Chrome will read it aloud.</div>';
  }

  h += '<div class="card">';

  if (isAudio) {
    const a = player.audioEl;
    const dur = a.duration || 0;
    const pct = dur ? (a.currentTime / dur) * 100 : 0;
    h += '<div class="now-section">Recording</div>';
    h += '<p class="now-text">' + esc(l.title || 'Lesson') + '</p>';
    h += '<div class="progress"><i style="width:' + pct + '%"></i></div>';
    h += '<div class="small muted">' + fmtTime(a.currentTime) + ' / ' +
      (dur ? fmtTime(dur) : '--:--') + '</div>';
  } else {
    const seg = player.segments[player.idx];
    const total = player.segments.length;
    const pct = total ? Math.round((player.idx / total) * 100) : 0;
    let body;
    if (!seg) {
      body = '<p class="now-text muted">Lesson complete.</p>';
    } else if (seg.type === 'silence') {
      body = '<p class="now-text is-silence"><span class="silence-dot"></span>' +
        'Your turn &mdash; <span id="silence-count">' + Math.round(seg.ms / 1000) + ' seconds</span></p>';
    } else {
      const t = segmentText(seg);
      body = '<p class="now-text' + (seg.type === 'scripture' ? ' is-scripture' : '') + '">' +
        (state.settings.showText ? esc(t) : '&nbsp;') + '</p>';
    }
    h += '<div class="now-section">' + esc(seg ? seg.section : 'Finished') + '</div>';
    h += body;
    h += '<div class="progress"><i style="width:' + pct + '%"></i></div>';
    h += '<div class="small muted">Step ' + Math.min(player.idx + 1, total) + ' of ' + total + '</div>';
  }

  h += '<div class="controls">' +
    '<button class="ctl" data-skip="-1" aria-label="Back">&#9194;</button>' +
    '<button class="ctl play" data-playpause aria-label="Play or pause">' +
    (player.playing ? '&#10073;&#10073;' : '&#9654;') + '</button>' +
    '<button class="ctl" data-skip="1" aria-label="Forward">&#9193;</button>' +
    '</div></div>';

  h += '<div class="row small">' +
    '<button class="btn ghost small" data-driving>' +
    (state.settings.driving ? 'Normal size' : 'Big controls') + '</button>';
  if (!isAudio) {
    h += '<button class="btn ghost small" data-showtext>' +
      (state.settings.showText ? 'Hide text' : 'Show text') + '</button>';
  }
  if (l.audio && !player.audioFailed) {
    h += '<button class="btn ghost small" data-togglemode>' +
      (isAudio ? 'Read it live instead' : 'Play the recording') + '</button>';
  }
  h += '<button class="btn ghost small" data-finish>Mark finished</button></div>';

  if (isAudio) {
    h += '<p class="small muted" style="margin-top:16px">This is a recorded file, so it keeps ' +
      'playing with the screen locked and the phone in your pocket. The prayer list is not ' +
      'recorded into it &mdash; open the Prayer tab to pray through the current list.</p>';
  } else {
    h += '<p class="small muted" style="margin-top:16px">Speech stops if the screen locks or you ' +
      'switch apps &mdash; that is a phone-browser limit, not a bug. Keep this page open while ' +
      'listening, or render an MP3 for this lesson (see the README).</p>';
  }

  el('view').innerHTML = h;
  el('view').querySelector('[data-playpause]').onclick = playPause;
  el('view').querySelectorAll('[data-skip]').forEach(b =>
    b.onclick = () => skip(+b.dataset.skip));
  el('view').querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  el('view').querySelector('[data-driving]').onclick = () => {
    state.settings.driving = !state.settings.driving; save(); applyDriving(); renderPlayer();
  };
  const st = el('view').querySelector('[data-showtext]');
  if (st) st.onclick = () => {
    state.settings.showText = !state.settings.showText; save(); renderPlayer();
  };
  const tm = el('view').querySelector('[data-togglemode]');
  if (tm) tm.onclick = () => {
    state.settings.forceSpeech = !state.settings.forceSpeech;
    save();
    openLesson(player.lesson.id);
  };
  el('view').querySelector('[data-finish]').onclick = () => {
    stopPlayback();
    if (player.lesson && player.lesson.id === '__review') finishReview(player.lesson.reviewList);
    else finishLesson(player.lesson);
  };
}

function applyDriving() {
  document.body.classList.toggle('driving', !!state.settings.driving);
}

function finishLesson(lesson) {
  if (!lesson) return go('home');
  state.completed[lesson.id] = today();
  save();
  const verses = lesson.verses || [];
  if (!verses.length) { go('home'); return; }
  renderScorecard(verses, 'Lesson ' + lesson.number + ' finished');
}

function finishReview(list) {
  renderScorecard(list, 'Review finished');
}

function renderScorecard(verses, heading) {
  let h = '<h2 class="section">' + esc(heading) + '</h2>';
  h += '<div class="card"><p>How did the recall go? Be honest &mdash; a verse you ' +
    'half-remembered should come back sooner.</p>';
  verses.forEach((v, i) => {
    h += '<div class="verse-row">' +
      '<div class="verse-ref">' + esc(v.ref) + '</div>' +
      '<div class="verse-text">' + esc(v.text) + '</div>' +
      '<div class="row"><button class="btn primary small" data-got="' + i + '">Got it</button>' +
      '<button class="btn small" data-missed="' + i + '">Needs work</button>' +
      '<span class="small muted" data-result="' + i + '"></span></div></div>';
  });
  h += '<div class="row" style="margin-top:16px">' +
    '<button class="btn" data-go="home">Done</button></div></div>';
  el('view').innerHTML = h;

  const mark = (i, gotIt) => {
    recordVerse(verses[i], gotIt);
    const r = el('view').querySelector('[data-result="' + i + '"]');
    const e = state.verses[verses[i].ref];
    r.textContent = e.nextReview === today()
      ? (gotIt ? 'Again later in this session' : 'Needs work — again later in this session')
      : (gotIt ? 'Next review ' : 'Back sooner — next review ') + prettyDate(e.nextReview);
    renderTabs();
  };
  el('view').querySelectorAll('[data-got]').forEach(b =>
    b.onclick = () => mark(+b.dataset.got, true));
  el('view').querySelectorAll('[data-missed]').forEach(b =>
    b.onclick = () => mark(+b.dataset.missed, false));
  el('view').querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
}

/* ---------- review tab ---------- */

function renderReview() {
  const due = dueVerses();
  let h = '<h2 class="section">Due today</h2>';
  if (!due.length) {
    h += '<div class="empty">Nothing due. Finish a lesson and its verse will be scheduled for ' +
      'later today, tomorrow, three days, a week, two weeks, and a month out.</div>';
  } else {
    h += '<div class="card">' + due.map(v =>
      '<div class="verse-row"><div class="verse-ref">' + esc(v.ref) +
      ' <span class="pill due">due ' + prettyDate(v.nextReview) + '</span></div>' +
      '<div class="verse-text">' + esc(v.text) + '</div></div>').join('') +
      '<div class="row" style="margin-top:16px">' +
      '<button class="btn primary" data-startreview>Start quick review</button></div></div>';
  }
  el('view').innerHTML = h;
  const b = el('view').querySelector('[data-startreview]');
  if (b) b.onclick = () => { startReview(); view = 'player'; renderTabs(); renderPlayer(); };
}

/* ---------- verses tab ---------- */

function renderVerses() {
  const all = Object.values(state.verses)
    .sort((a, b) => (a.nextReview || '').localeCompare(b.nextReview || ''));
  let h = '<h2 class="section">Verse mastery</h2>';
  if (!all.length) {
    h += '<div class="empty">No verses tracked yet.</div>';
  } else {
    h += '<div class="card">' + all.map(v => {
      const t = today();
      const isDue = v.nextReview && v.nextReview <= t;
      return '<div class="verse-row">' +
        '<div class="verse-ref">' + esc(v.ref) + ' ' +
        '<span class="pill ' + esc(v.status) + '">' + esc(v.status) + '</span>' +
        (isDue ? ' <span class="pill due">due</span>' : '') + '</div>' +
        '<div class="verse-text">' + esc(v.text) + '</div>' +
        '<div class="small muted">' + esc(v.translation || 'KJV') +
        ' &middot; last reviewed ' + prettyDate(v.lastReviewed) +
        ' &middot; next ' + prettyDate(v.nextReview) + '</div></div>';
    }).join('') + '</div>';
  }
  el('view').innerHTML = h;
}

/* ---------- prayer tab ---------- */

const PR_STATES = ['active', 'updated', 'answered', 'paused', 'closed'];

/* The cumulative foundation prayer, from lessons.json. The master plan asks for
   a versioned record so wording a listener already learned is never silently
   replaced, so earlier versions are listed too rather than overwritten. */
function foundationPrayerCard() {
  const fp = catalog && catalog.foundationPrayer;
  if (!fp || !Array.isArray(fp.lines) || !fp.lines.length) return '';

  const lines = ls => '<div class="fp-lines">' +
    ls.map(l => '<div>' + esc(l) + '</div>').join('') + '</div>';

  let h = '<h2 class="section">Foundation prayer' +
    (fp.version ? ' <span class="pill">' + esc(fp.version) + '</span>' : '') + '</h2>';
  h += '<div class="card">' + lines(fp.lines) +
    '<p class="small muted">Learned a line at a time across the lessons. These words are ' +
    'scaffolding for starting a prayer, never a replacement for telling God what is actually ' +
    'going on.</p>';

  const history = (catalog.foundationPrayerHistory || [])
    .filter(v => Array.isArray(v.lines) && v.lines.length);
  if (history.length) {
    h += history.map(v =>
      '<details class="fp-old"><summary>Earlier wording: ' + esc(v.version || 'previous') +
      '</summary>' + lines(v.lines) + '</details>').join('');
  }
  return h + '</div>';
}

function renderPrayer() {
  let h = '';
  h += '<h2 class="section">Living prayer register</h2>';
  h += '<div class="card"><p class="small muted" style="margin-top:0">A request stays active in every ' +
    'lesson until you change it here. Nothing is ever closed automatically, and no detail is ' +
    'added that you did not type.</p>';

  h += '<label class="field"><span>Person or need</span>' +
    '<input type="text" id="pr-person" placeholder="However you want them named out loud"></label>';
  h += '<label class="field"><span>Specific request</span>' +
    '<textarea id="pr-request" rows="2" placeholder="Only what you want prayed for"></textarea></label>';
  h += '<button class="btn primary" id="pr-add">Add request</button></div>';

  const groups = [
    ['Active', state.prayer.filter(r => r.status === 'active' || r.status === 'updated')],
    ['Thanksgiving', state.prayer.filter(r => r.status === 'answered')],
    ['Paused', state.prayer.filter(r => r.status === 'paused')],
    ['Closed', state.prayer.filter(r => r.status === 'closed')],
  ];

  for (const [name, items] of groups) {
    if (!items.length) continue;
    h += '<h2 class="section">' + name + ' (' + items.length + ')</h2><div class="card">';
    h += items.map(r =>
      '<div class="pr-item is-' + esc(r.status) + '">' +
      '<div class="pr-who">' + esc(r.person) +
      ' <span class="pill">' + esc(r.status) + '</span></div>' +
      (r.request ? '<div class="pr-what">' + esc(r.request) + '</div>' : '') +
      (r.latestUpdate ? '<div class="pr-note">Latest: ' + esc(r.latestUpdate) + '</div>' : '') +
      '<div class="pr-note">Added ' + prettyDate(r.dateAdded) + '</div>' +
      '<div class="pr-actions">' +
      '<button data-note="' + r.id + '">Add update</button>' +
      PR_STATES.filter(s => s !== r.status && s !== 'updated')
        .map(s => '<button data-status="' + r.id + '|' + s + '">' +
          (s === 'answered' ? 'Answered' : s[0].toUpperCase() + s.slice(1)) + '</button>').join('') +
      '<button data-del="' + r.id + '" style="color:#b3401f">Delete</button>' +
      '</div></div>').join('');
    h += '</div>';
  }

  if (!state.prayer.length) {
    h += '<div class="empty">No requests recorded yet.</div>';
  }

  h += foundationPrayerCard();

  h += '<div class="card"><h2 class="section" style="margin-top:0">Backup</h2>' +
    '<p class="small muted">This register lives only in this browser on this device. It is never ' +
    'uploaded and never sent to a voice service. Clearing your browser data erases it, so export ' +
    'a copy now and then.</p><div class="row">' +
    '<button class="btn small" id="pr-export">Export backup</button>' +
    '<button class="btn small" id="pr-import">Import backup</button>' +
    '<input type="file" id="pr-file" accept="application/json" hidden></div></div>';

  el('view').innerHTML = h;

  el('pr-add').onclick = () => {
    const person = el('pr-person').value.trim();
    const request = el('pr-request').value.trim();
    if (!person) { el('pr-person').focus(); return; }
    state.prayer.push({
      id: 'p' + Date.now().toString(36),
      person, request,
      dateAdded: today(),
      status: 'active',
      latestUpdate: '',
      includeNext: true,
    });
    save(); renderPrayer();
  };

  el('view').querySelectorAll('[data-status]').forEach(b => b.onclick = () => {
    const [id, status] = b.dataset.status.split('|');
    const r = state.prayer.find(x => x.id === id);
    if (!r) return;
    if (status === 'closed' &&
      !confirm('Close this request? It will stop being prayed for in lessons.')) return;
    r.status = status;
    save(); renderPrayer();
  });

  el('view').querySelectorAll('[data-note]').forEach(b => b.onclick = () => {
    const r = state.prayer.find(x => x.id === b.dataset.note);
    if (!r) return;
    const note = prompt('What is the latest? (This does not close the request.)', r.latestUpdate || '');
    if (note === null) return;
    r.latestUpdate = note.trim();
    if (r.status === 'active') r.status = 'updated';
    save(); renderPrayer();
  });

  el('view').querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    if (!confirm('Delete this entry completely? Use Close instead if you just want to stop praying for it.')) return;
    state.prayer = state.prayer.filter(x => x.id !== b.dataset.del);
    save(); renderPrayer();
  });

  el('pr-export').onclick = exportBackup;
  el('pr-import').onclick = () => el('pr-file').click();
  el('pr-file').onchange = e => {
    const f = e.target.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const data = JSON.parse(fr.result);
        if (!confirm('Replace everything saved on this device with the backup?')) return;
        state = Object.assign(defaultState(), data);
        save(); renderPrayer(); renderTabs();
      } catch (err) { alert('That file could not be read as a backup.'); }
    };
    fr.readAsText(f);
  };
}

function exportBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'scripture-recall-backup-' + today() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- settings ---------- */

function renderSettings() {
  let h = '<h2 class="section">Voice</h2><div class="card">';
  if (!speechSupported) {
    h += '<p class="muted">This browser cannot speak. Try Safari or Chrome.</p>';
  } else {
    h += '<div class="notice" id="voice-warning"></div>';
    h += '<label class="field"><span>Narrator voice</span><select id="voice-select"></select></label>';
    h += '<p class="small muted"><strong>To get a genuinely human voice (free, a few minutes):</strong><br>' +
      '<b>iPhone or iPad:</b> Settings &rsaquo; Accessibility &rsaquo; Spoken Content &rsaquo; Voices ' +
      '&rsaquo; English &mdash; download one marked <i>Enhanced</i> or <i>Premium</i>. Evan, Nathan ' +
      'and Tom are good male narrators.<br>' +
      '<b>Mac:</b> System Settings &rsaquo; Accessibility &rsaquo; Spoken Content &rsaquo; ' +
      'System Voice &rsaquo; Manage Voices &mdash; same idea.<br>' +
      'Reload this page afterwards and the new voice appears in the list above.</p>';
    h += '<label class="field"><span>Speed &mdash; <b id="rate-val">' +
      (+state.settings.rate).toFixed(2) + '</b></span>' +
      '<input type="range" id="rate" min="0.7" max="1.3" step="0.05" value="' +
      state.settings.rate + '" style="width:100%"></label>';
    h += '<button class="btn" id="test-voice">Test with James 1:19</button>';
  }
  h += '</div>';

  h += '<h2 class="section">Display</h2><div class="card"><div class="row">' +
    '<button class="btn small" id="t-driving">' +
    (state.settings.driving ? 'Big controls: on' : 'Big controls: off') + '</button>' +
    '<button class="btn small" id="t-text">' +
    (state.settings.showText ? 'Lesson text: shown' : 'Lesson text: hidden') + '</button>' +
    '</div></div>';

  h += '<h2 class="section">Your data</h2><div class="card">' +
    '<p class="small muted" style="margin-top:0">Verse progress and the prayer register are saved in ' +
    'this browser only. Nothing leaves the device.</p><div class="row">' +
    '<button class="btn small" id="s-export">Export backup</button>' +
    '<button class="btn small danger" id="s-reset">Erase everything</button></div></div>';

  el('view').innerHTML = h;
  renderVoicePicker();

  if (speechSupported) {
    el('rate').oninput = e => {
      state.settings.rate = +e.target.value;
      el('rate-val').textContent = (+state.settings.rate).toFixed(2);
      save();
    };
    el('test-voice').onclick = () => {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(
        'Wherefore, my beloved brethren, let every man be swift to hear, slow to speak, slow to wrath. ' +
        'James, chapter one, verse nineteen.');
      const v = currentVoice();
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = (+state.settings.rate || 0.95) * 0.88;
      synth.speak(u);
    };
  }

  el('t-driving').onclick = () => {
    state.settings.driving = !state.settings.driving; save(); applyDriving(); renderSettings();
  };
  el('t-text').onclick = () => {
    state.settings.showText = !state.settings.showText; save(); renderSettings();
  };
  el('s-export').onclick = exportBackup;
  el('s-reset').onclick = () => {
    if (!confirm('Erase all verse progress and every prayer request on this device? This cannot be undone.')) return;
    if (!confirm('Really erase? Export a backup first if you are not sure.')) return;
    state = defaultState();
    save(); renderTabs(); go('home');
  };
}

function renderVoicePicker() {
  const sel = document.getElementById('voice-select');
  if (!sel) return;
  const label = v => {
    const n = v.name.toLowerCase();
    if (/enhanced|premium/.test(n)) return ' — high quality';
    if (/siri/.test(n)) return ' — Siri';
    if (isJunkVoice(v.name)) return ' — novelty, sounds robotic';
    return '';
  };
  sel.innerHTML = voices.map(v =>
    '<option value="' + esc(v.voiceURI) + '"' +
    (v.voiceURI === state.settings.voiceURI ? ' selected' : '') + '>' +
    esc(v.name) + ' (' + esc(v.lang) + ')' + esc(label(v)) + '</option>').join('');
  sel.onchange = () => { state.settings.voiceURI = sel.value; save(); };

  const warn = document.getElementById('voice-warning');
  if (warn) {
    const best = pickBestVoice();
    const hasGood = voices.some(v => /enhanced|premium/i.test(v.name));
    warn.innerHTML = hasGood
      ? '<strong>Good.</strong> A high-quality voice is installed on this device.'
      : '<strong>Only the basic voices are installed on this device.</strong> That is why it ' +
        'sounds robotic. Downloading an enhanced voice is free and makes the single biggest ' +
        'difference &mdash; see the steps below. Currently using ' +
        esc(best ? best.name : 'the system default') + '.';
  }
}

/* ============================== go ============================== */

applyDriving();
boot();

window.addEventListener('beforeunload', () => { if (synth) synth.cancel(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && player.playing) pausePlayback();
});
