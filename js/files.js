/* files.js: attach files (button, paste, drag and drop; pictures.js hands the non-pictures over),
   upload them to the backend, show the waiting files above the input box, and draw the file chips in your
   message bubbles: part counter, arrows, Trust and remove. */
import { $ } from './core.js';
import { LIVE } from './data.js';
import { notify } from './pictures.js';

const BASE = 'http://localhost:8000';  // same address as ui.js
const MAX_FILES = 3;        // keep equal to file_max in hardware.py
const MAX_BYTES = 1000000;  // keep equal to file_max_bytes in hardware.py
const EXTS = new Set(['.py', '.sql', '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.ps1', '.sh', '.bat', '.json',
  '.csv', '.tsv', '.yaml', '.yml', '.xml', '.log', '.txt', '.md', '.toml', '.ini', '.cfg', '.conf', '.java', '.c',
  '.cpp', '.h', '.cs', '.go', '.rs', '.rb', '.php']);  // keep equal to FILE_EXTS in config.py
const NAMES = new Set(['.env', '.gitignore', 'dockerfile', 'makefile']);  // keep equal to FILE_NAMES in config.py
const JSON_HEAD = { 'Content-Type': 'application/json' };

const strip = $('fileStrip');
const held = [];   // files the backend is holding for the next message: { id, name, size, parts, trusted }
let uploading = 0;
let busyNow = false;  // Jarvis is thinking or speaking: the arrows wait

export const count = () => held.length;
export const busy = () => uploading > 0;

const allowed = name => {
  const low = name.toLowerCase(), i = low.lastIndexOf('.');
  return NAMES.has(low) || (i > 0 && EXTS.has(low.slice(i)));
};
const fmtSize = n => n < 1000 ? n + ' B' : (n / 1000).toFixed(n < 10000 ? 1 : 0) + ' KB';

function mk(tag, cls, text, title) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (title) e.title = title;
  if (tag === 'button') e.type = 'button';
  return e;
}

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: JSON_HEAD, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, d };
}

const toDataUrl = blob => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
});

/* ---------- files waiting above the input box ---------- */
export async function addFile(f) {
  if (!allowed(f.name)) { notify("That file type can't be read yet."); return; }
  if (f.size > MAX_BYTES) { notify('That file is too big. The limit is ' + Math.round(MAX_BYTES / 1000) + ' KB.'); return; }
  if (held.length + uploading >= MAX_FILES) { notify(MAX_FILES + ' files is the max on one message. Remove one to add another.'); return; }
  if (!LIVE.on) { notify("Jarvis isn't connected. Start the backend and try again."); return; }
  uploading++;
  try {
    const { ok, d } = await post('/file', { name: f.name, data: await toDataUrl(f) });
    if (!ok) { notify(d.detail || 'The upload failed. Try again.'); return; }
    held.push({ id: d.id, name: d.name, size: d.size, parts: d.parts, trusted: false });
    renderHeld();
  } catch (err) {
    notify("That file couldn't be read.");
  } finally {
    uploading--;
  }
}

function renderHeld() {
  strip.textContent = '';
  for (const p of held) {
    const el = mk('div', 'fchip');
    const meta = mk('span', 'fmeta', p.parts > 1 ? p.parts + ' parts' : fmtSize(p.size),
      p.parts > 1 ? 'Jarvis reads one part at a time; use the arrows after sending' : '');
    const trust = mk('button', 'fbtn' + (p.trusted ? ' on' : ''), p.trusted ? 'Trusted \u2713' : 'Trust',
      'Click if you know this file is safe, so tools can run while it is in view.');
    trust.addEventListener('click', async () => {
      try {
        const { d } = await post('/file/trust', { id: p.id, on: !p.trusted });
        if (d.ok) { p.trusted = !p.trusted; renderHeld(); }
      } catch (err) { notify("Couldn't change that. Try again."); }
    });
    const x = mk('button', 'fbtn', '\u00D7', 'Remove');
    x.addEventListener('click', () => {
      const i = held.findIndex(h => h.id === p.id);
      if (i >= 0) held.splice(i, 1);
      renderHeld();
      post('/file/remove', { id: p.id }).catch(() => {});
    });
    el.append(mk('span', 'fname', p.name, p.name), meta, trust, x);
    strip.appendChild(el);
  }
}

/* ---------- chips in your message bubbles ---------- */
const known = new Map();  // file id -> { name, part, parts, trusted, size, gone, removed, chips: [chip, ...] }

function paint(id) {
  const k = known.get(id);
  if (!k) return;
  k.chips.forEach((c, n) => {
    const newest = n === k.chips.length - 1;  // only the newest chip of a file has working buttons
    const act = newest && !k.removed;
    c.el.classList.toggle('gone', k.removed || k.gone || !newest);
    c.el.title = k.removed ? 'This file was removed from the chat'
      : !newest ? 'An older part. Jarvis has moved on.'
      : k.gone ? 'Jarvis can no longer see this. Say "reload the file" to show it again.' : '';
    c.meta.textContent = k.removed ? 'removed' : c.base;
    c.prev.hidden = c.next.hidden = !act || k.parts < 2;
    c.trust.hidden = c.rm.hidden = !act;
    c.prev.disabled = busyNow || k.part <= 1;
    c.next.disabled = busyNow || k.part >= k.parts;
    c.trust.textContent = k.trusted ? 'Trusted \u2713' : 'Trust';
    c.trust.classList.toggle('on', k.trusted);
    c.trust.title = k.trusted ? 'Trusted: tools can run while this file is in view. Click to undo.'
      : 'Click if you know this file is safe, so tools can run.';
  });
}

async function stepFile(id, delta) {
  try {
    const { ok, d } = await post('/file/step', { id, delta });
    if (!ok) notify(d.detail || "Couldn't load that part.");
  } catch (err) { notify("Couldn't load that part."); }
}

async function toggleTrust(id) {
  const k = known.get(id);
  const want = !k.trusted;  // decided before the request, so the live update from the backend cannot flip it back
  try {
    const { d } = await post('/file/trust', { id, on: want });
    if (d.ok) { k.trusted = want; paint(id); }
    else notify('That file is no longer attached.');
  } catch (err) { notify("Couldn't change that. Try again."); }
}

async function removeFile(id) {
  const k = known.get(id);
  k.removed = true; paint(id);
  post('/file/remove', { id }).catch(() => {});
}

function makeChip(id, info) {
  const el = mk('div', 'fchip');
  const base = info.parts > 1 ? 'part ' + info.part + ' of ' + info.parts : fmtSize(info.size);
  const meta = mk('span', 'fmeta', base);
  const prev = mk('button', 'fbtn', '\u25C2', 'Previous part');
  const next = mk('button', 'fbtn', '\u25B8', 'Next part');
  const trust = mk('button', 'fbtn');
  const rm = mk('button', 'fbtn', '\u00D7', 'Remove this file from the chat');
  prev.addEventListener('click', () => stepFile(id, -1));
  next.addEventListener('click', () => stepFile(id, 1));
  trust.addEventListener('click', () => toggleTrust(id));
  rm.addEventListener('click', () => removeFile(id));
  el.append(mk('span', 'fname', info.name, info.name), meta, prev, next, trust, rm);
  return { el, meta, base, prev, next, trust, rm };
}

/* The files a message carried leave the waiting strip; returns them for the chat bubble. */
export function takeUsed(infos) {
  for (const i of infos) {
    const j = held.findIndex(p => p.id === i.id);
    if (j >= 0) held.splice(j, 1);
  }
  renderHeld();
  return infos;
}

/* One row of chips for your message bubble (null when there are none). */
export function buildChips(infos) {
  if (!infos.length) return null;
  const row = mk('div', 'fchips');
  for (const i of infos) {
    let k = known.get(i.id);
    if (!k) { k = { chips: [] }; known.set(i.id, k); }
    Object.assign(k, { name: i.name, part: i.part, parts: i.parts, trusted: i.trusted, size: i.size, gone: false, removed: false });
    const c = makeChip(i.id, i);
    k.chips.push(c);
    row.appendChild(c.el);
  }
  for (const i of infos) paint(i.id);
  return row;
}

/* The backend's list of attached files changed (a part, Trust, a removal): bring every chip up to date. */
export function syncFiles(list) {
  const seen = new Set();
  for (const i of list) {
    seen.add(i.id);
    const k = known.get(i.id);
    if (k) Object.assign(k, { part: i.part, parts: i.parts, trusted: i.trusted });
  }
  known.forEach((k, id) => { if (!seen.has(id)) k.removed = true; paint(id); });
}

/* Jarvis can no longer see these files: dim them. */
export function filesExpired(ids) {
  for (const id of ids) {
    const k = known.get(id);
    if (k) { k.gone = true; paint(id); }
  }
}

export function setFilesBusy(on) {
  busyNow = on;
  known.forEach((_, id) => paint(id));
}

/* The page just connected: the backend forgets waiting files, and says which files are still attached. */
export function resetFiles() {
  held.length = 0;
  renderHeld();
  fetch(BASE + '/file/sync', { method: 'POST' }).then(r => r.json()).then(d => syncFiles(d.files || [])).catch(() => {});
}