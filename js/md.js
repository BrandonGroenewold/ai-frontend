/* md.js: a small, safe markdown renderer for Jarvis's chat replies.
   It builds DOM elements and sets text with textContent only. It never uses innerHTML,
   so nothing the model writes can run as HTML or script. */

const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*|\*([^\s*](?:[^*]*?[^\s*])?)\*|~~([^\s~](?:[\s\S]*?[^\s~])?)~~|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)|(https?:\/\/[^\s<]+)/.source;
const SAFE_URL = /^https?:\/\//i;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/;

const isFence = s => FENCE.test(s);
const startsBlock = s => isFence(s) || HEAD.test(s) || HR.test(s) || ITEM.test(s) || /^\s*>/.test(s);

/* ---------- inline: bold, italic, strike, code, links ---------- */
function makeLink(parent, text, url) {
  if (!SAFE_URL.test(url)) { parent.append(text); return; }  // only http and https become links
  const a = document.createElement('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
  a.textContent = text;
  parent.appendChild(a);
}
function inline(text, parent) {
  const re = new RegExp(INLINE, 'g');  // a fresh one per call, since inline() calls itself
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const c = document.createElement('code'); c.textContent = m[2].trim(); parent.appendChild(c);
    } else if (m[3] !== undefined) {
      const b = document.createElement('strong'); inline(m[3], b); parent.appendChild(b);
    } else if (m[4] !== undefined) {
      const i = document.createElement('em'); inline(m[4], i); parent.appendChild(i);
    } else if (m[5] !== undefined) {
      const s = document.createElement('del'); inline(m[5], s); parent.appendChild(s);
    } else if (m[6] !== undefined) {
      makeLink(parent, m[6], m[7]);
    } else {
      const url = m[8].replace(/[.,;:!?)\]]+$/, '');  // trailing punctuation is not part of the address
      makeLink(parent, url, url);
      re.lastIndex = m.index + url.length;
    }
    last = re.lastIndex;
  }
  if (last < text.length) parent.append(text.slice(last));
}

/* ---------- code block with a Copy button ---------- */
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}
function codeBlock(code, lang) {
  const wrap = document.createElement('div'); wrap.className = 'mdCode';
  const bar = document.createElement('div'); bar.className = 'mdCodeBar';
  const tag = document.createElement('span'); tag.textContent = lang || 'code';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'mdCopy'; btn.textContent = 'Copy';
  btn.addEventListener('click', async () => {
    const ok = await copyText(code);
    btn.textContent = ok ? 'Copied \u2713' : 'Failed';
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  });
  bar.append(tag, btn);
  const pre = document.createElement('pre'); const c = document.createElement('code');
  c.textContent = code; pre.appendChild(c);
  wrap.append(bar, pre);
  return wrap;
}
function takeFence(lines, i) {  // reads a fenced block starting at line i: [element, next line]
  const fm = lines[i].match(FENCE), ch = fm[1][0], n = fm[1].length, code = [];
  i++;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (t.length >= n && t === ch.repeat(t.length)) break;  // the closing fence
    code.push(lines[i++]);
  }
  return [codeBlock(code.join('\n'), fm[2]), i + 1];  // an unclosed block (still streaming) just ends at the last line
}

/* ---------- lists ---------- */
function list(lines, i, parent) {
  const first = lines[i].match(ITEM);
  const base = first[1].length, ordered = /\d/.test(first[2]);
  const el = document.createElement(ordered ? 'ol' : 'ul');
  if (ordered) { const s = parseInt(first[2], 10); if (s !== 1) el.start = s; }
  let li = null;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {  // a blank line ends the list unless another item follows
      let j = i; while (j < lines.length && !lines[j].trim()) j++;
      const nx = j < lines.length && lines[j].match(ITEM);
      if (nx && nx[1].length >= base) { i = j; continue; }
      break;
    }
    const m = line.match(ITEM);
    if (m && !HR.test(line)) {
      const ind = m[1].length;
      if (ind < base) break;
      if (ind > base && li) { i = list(lines, i, li); continue; }  // a nested list
      if (ind === base && ordered !== /\d/.test(m[2])) break;      // a different kind of list starts
      li = document.createElement('li'); el.appendChild(li); inline(m[3], li); i++;
      continue;
    }
    if (li && isFence(line)) { const [blk, ni] = takeFence(lines, i); li.appendChild(blk); i = ni; continue; }
    if (li && /^\s+/.test(line)) { li.append(' '); inline(line.trim(), li); i++; continue; }  // a wrapped line of the same item
    break;
  }
  parent.appendChild(el);
  return i;
}

/* ---------- tables ---------- */
function splitRow(s) {
  s = s.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}
function table(head, sep, rows) {
  const aligns = splitRow(sep).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
  const wrap = document.createElement('div'); wrap.className = 'mdTable';
  const t = document.createElement('table');
  const row = (cells, tag, parent) => {
    const tr = document.createElement('tr');
    cells.forEach((c, k) => {
      const cell = document.createElement(tag);
      if (aligns[k]) cell.style.textAlign = aligns[k];
      inline(c, cell); tr.appendChild(cell);
    });
    parent.appendChild(tr);
  };
  const th = document.createElement('thead'), tb = document.createElement('tbody');
  row(splitRow(head), 'th', th);
  rows.forEach(r => row(splitRow(r), 'td', tb));
  t.append(th, tb); wrap.appendChild(t);
  return wrap;
}

/* ---------- blocks ---------- */
function blocks(lines, parent) {
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (isFence(line)) { const [blk, ni] = takeFence(lines, i); parent.appendChild(blk); i = ni; continue; }

    const h = line.match(HEAD);
    if (h) {
      const el = document.createElement('h' + h[1].length); el.className = 'mdH';
      inline(h[2], el); parent.appendChild(el); i++; continue;
    }
    if (HR.test(line)) { parent.appendChild(document.createElement('hr')); i++; continue; }

    if (/^\s*>/.test(line)) {
      const inner = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) inner.push(lines[i++].replace(/^\s*> ?/, ''));
      const bq = document.createElement('blockquote'); blocks(inner, bq); parent.appendChild(bq);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && SEP.test(lines[i + 1])) {
      const head = line, sep = lines[i + 1], rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(lines[i++]);
      parent.appendChild(table(head, sep, rows));
      continue;
    }

    if (ITEM.test(line)) { i = list(lines, i, parent); continue; }

    const buf = [];  // a paragraph: runs until a blank line or the start of another block
    while (i < lines.length && lines[i].trim() && (buf.length === 0 || !startsBlock(lines[i]))) buf.push(lines[i++]);
    const p = document.createElement('p');
    buf.forEach((l, k) => { if (k) p.appendChild(document.createElement('br')); inline(l.trim(), p); });
    parent.appendChild(p);
  }
}

/* markdown text in, finished elements out (replaces whatever was in el) */
export function renderMd(src, el) {
  const frag = document.createDocumentFragment();
  blocks(String(src).replace(/\r\n?/g, '\n').split('\n'), frag);
  el.replaceChildren(frag);
}