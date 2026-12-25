// Review 12 test harness (no dependencies, Node >= 18).
// Loads the inline <script> of a single-file form calculator (fence-wind-calc/index.html or
// "glass railing/glass-railing-preliminary-calculator.html") into an isolated node:vm context with
// a small stub DOM built from the page's own markup: element ids, input defaults, select options
// and inline handlers. The page logic can then be exercised without a browser or network.
//
// The stub was cross-checked against jsdom and against headless Chrome on the pinned and the
// corrected files (same numbers, same status lines); see the Review 12 notes.
//
// Also exports an independent continuous-beam solver used as the reference for rail coefficients
// and support reactions. It shares no code with either calculator.
'use strict';
const fs = require('fs');
const vm = require('vm');

// ------------------------------------------------------------------------------------------
// markup helpers
// ------------------------------------------------------------------------------------------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', le: '\u2264', ge: '\u2265' };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    const k = e.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITIES, k) ? ENTITIES[k] : m;
  });
}
/** Visible text of an HTML fragment: tags dropped, entities decoded, whitespace collapsed. */
function plain(html) { return decode(String(html == null ? '' : html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }

function parseAttrs(text) {
  const out = {};
  const re = /([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(text))) out[m[1].toLowerCase()] = decode(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '');
  return out;
}

// HTML "valid floating-point number": what <input type=number> keeps; anything else becomes ''.
const FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;

function classList(initial) {
  const set = new Set(String(initial || '').split(/\s+/).filter(Boolean));
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    contains: (c) => set.has(c),
    toggle(c, on) { const want = on === undefined ? !set.has(c) : !!on; if (want) set.add(c); else set.delete(c); return want; },
  };
}

function makeElement(tag, a, pos) {
  const listeners = {};
  const el = {
    id: a.id || '', tagName: tag.toUpperCase(), innerHTML: '', style: {}, dataset: {}, files: [],
    classList: classList(a.class),
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, removeChild() {}, click() {}, focus() {},
    _listeners: listeners, _attrs: a, _pos: pos,
  };
  const disp = /(?:^|;)\s*display\s*:\s*([a-z-]+)/i.exec(a.style || '');
  if (disp) el.style.display = disp[1];
  Object.defineProperty(el, 'textContent', {
    get() { return plain(this.innerHTML); },
    set(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); },
  });
  return el;
}

function makeInput(a, pos) {
  const el = makeElement('input', a, pos);
  el.type = (a.type || 'text').toLowerCase();
  const toggle = el.type === 'checkbox' || el.type === 'radio';
  el.checked = 'checked' in a;
  const clean = (v) => {
    v = String(v);
    if (el.type === 'number' || el.type === 'range') return FLOAT.test(v) ? v : '';
    if (el.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
    return v;
  };
  let value = clean(a.value !== undefined ? a.value : (toggle ? 'on' : ''));
  Object.defineProperty(el, 'value', { get() { return value; }, set(v) { value = clean(v); }, enumerable: true });
  return el;
}

function makeTextarea(a, inner, pos) {
  const el = makeElement('textarea', a, pos);
  el.type = 'textarea';
  el.value = decode(inner.replace(/^\r?\n/, ''));
  return el;
}

function makeSelect(a, inner, pos) {
  const el = makeElement('select', a, pos);
  el.type = 'select-one';
  let options = [], value = '', html = '';
  const setOptions = (h) => {
    html = String(h);
    options = [];
    let selected = null, m;
    const re = /<option\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)(?=<\/option\s*>|<option\b|<\/?optgroup\b|$)/gi;
    while ((m = re.exec(html))) {
      const oa = parseAttrs(m[1]);
      const text = plain(m[2]);
      const v = oa.value !== undefined ? oa.value : text;
      options.push({ value: v, text });
      if ('selected' in oa) selected = v;
    }
    value = selected !== null ? selected : (options.length ? options[0].value : '');
  };
  setOptions(inner);
  Object.defineProperty(el, 'innerHTML', { get() { return html; }, set(h) { setOptions(h); } });
  // Like a real <select>: assigning a value that matches no option leaves nothing selected.
  Object.defineProperty(el, 'value', { get() { return value; }, set(v) { v = String(v); value = options.some((o) => o.value === v) ? v : ''; }, enumerable: true });
  Object.defineProperty(el, 'options', { get() { return options.map((o) => ({ value: o.value, text: o.text })); } });
  return el;
}

/** Build the stub DOM from the page markup (scripts, styles and comments excluded). */
function buildDom(pageHtml) {
  const markup = pageHtml.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');
  const lower = markup.toLowerCase();
  const els = {}, controls = [], tags = [];
  const re = /<([a-zA-Z][a-zA-Z0-9]*)\b/g;
  let m;
  while ((m = re.exec(markup))) {
    const tag = m[1].toLowerCase();
    let i = re.lastIndex, q = null;                       // quote-aware search for the end of the tag
    for (; i < markup.length; i++) {
      const ch = markup[i];
      if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break;
    }
    const a = parseAttrs(markup.slice(re.lastIndex, i));
    let next = i + 1, el = null;
    if (tag === 'select' || tag === 'textarea') {
      let close = lower.indexOf('</' + tag, next);
      if (close < 0) close = markup.length;
      const inner = markup.slice(next, close);
      el = tag === 'select' ? makeSelect(a, inner, m.index) : makeTextarea(a, inner, m.index);
      next = close;
    } else if (tag === 'input') el = makeInput(a, m.index);
    else if (a.id) el = makeElement(tag, a, m.index);
    tags.push({ tag, cls: a.class || '', start: m.index });
    if (el) {
      if (el.id) els[el.id] = el;
      if (tag === 'input' || tag === 'select' || tag === 'textarea') controls.push(el);
    }
    re.lastIndex = next;
  }
  // [start, end) of the first element carrying a class, for delegated listeners (event bubbling).
  const rangeOfClass = (cls) => {
    const t = tags.find((x) => x.cls.split(/\s+/).includes(cls));
    if (!t) return null;
    const tagRe = new RegExp('<(/?)' + t.tag + '\\b', 'gi');
    tagRe.lastIndex = t.start;
    let depth = 0, k;
    while ((k = tagRe.exec(markup))) { depth += k[1] ? -1 : 1; if (depth === 0) return [t.start, k.index]; }
    return [t.start, markup.length];
  };
  return { els, controls, rangeOfClass };
}

function inlineScript(html) {
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m, last = null;
  while ((m = re.exec(html))) last = m[1];
  if (!last) throw new Error('no inline script found');
  return last;
}

// ------------------------------------------------------------------------------------------
// page loader
// ------------------------------------------------------------------------------------------
const PASS = '[Satisfactory]', FAIL = '[CHECK]', DEMAND = '[DEMAND ONLY]';

function load(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const { els, controls, rangeOfClass } = buildDom(html);
  const containers = [];                                  // delegated-listener targets from querySelector('.class')
  const docListeners = {};
  const errors = [];

  const document = {
    readyState: 'complete',
    body: { appendChild() {}, removeChild() {} },
    getElementById(id) { return Object.prototype.hasOwnProperty.call(els, id) ? els[id] : null; },
    querySelector(sel) {
      const cm = /^\.([\w-]+)$/.exec(String(sel).trim());
      if (!cm) return null;
      let c = containers.find((x) => x.cls === cm[1]);
      if (!c) {
        const range = rangeOfClass(cm[1]);
        if (!range) return null;
        c = { cls: cm[1], range, el: makeElement('div', { class: cm[1] }, range[0]) };
        containers.push(c);
      }
      return c.el;
    },
    querySelectorAll(sel) {
      const want = String(sel).split(',').map((s) => s.trim().toLowerCase());
      return controls.filter((c) => want.includes(c.tagName.toLowerCase()));
    },
    createElement(tag) { const e = makeElement(tag, {}, -1); e.href = ''; e.download = ''; return e; },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  };
  const sandbox = {
    document,
    console: { log() {}, info() {}, debug() {}, warn() {}, error(...a) { errors.push(a.map(String).join(' ')); } },
    alert() {}, confirm() { return false; }, prompt() { return null; },
    location: { reload() {}, href: 'https://review12.invalid/' },
    setTimeout, clearTimeout,
    FileReader: function FileReader() {}, Blob: function Blob() {}, URL: { createObjectURL() { return ''; }, revokeObjectURL() {} },
    print() {},
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(inlineScript(html), sandbox, { filename: htmlPath });
  (docListeners.DOMContentLoaded || []).forEach((fn) => fn({ type: 'DOMContentLoaded' }));

  const inlineCache = new Map();
  const runInline = (code, el, ev) => {
    if (!inlineCache.has(code)) inlineCache.set(code, vm.runInContext('(function(event){' + code + '\n})', sandbox));
    return inlineCache.get(code).call(el, ev);
  };
  // One event as a browser delivers it: the control's inline handler, its own listeners, then every
  // ancestor that the page reached through querySelector('.class'), then document.
  const fire = (el, type) => {
    const ev = { type, target: el, currentTarget: el, bubbles: true, preventDefault() {}, stopPropagation() {} };
    const inline = el._attrs['on' + type];
    if (inline) runInline(inline, el, ev);
    (el._listeners[type] || []).slice().forEach((fn) => fn.call(el, ev));
    containers.filter((c) => el._pos > c.range[0] && el._pos < c.range[1])
      .forEach((c) => (c.el._listeners[type] || []).slice().forEach((fn) => fn.call(c.el, ev)));
    (docListeners[type] || []).slice().forEach((fn) => fn.call(document, ev));
  };
  const need = (id) => { const e = document.getElementById(id); if (!e) throw new Error('calculator has no element #' + id); return e; };

  const api = {
    ctx: sandbox, els, errors,
    has: (id) => !!document.getElementById(id),
    el: need,
    /** A field edit as the page receives it from a user: new value, then input and change events. */
    set(id, value) {
      const e = need(id);
      if (e.type === 'checkbox' || e.type === 'radio') e.checked = !!value; else e.value = value;
      fire(e, 'input'); fire(e, 'change');
      return api;
    },
    setMany(obj) { Object.keys(obj).forEach((k) => api.set(k, obj[k])); return api; },
    form: () => vm.runInContext('readForm()', sandbox),
    compute: () => vm.runInContext('computeAll(readForm())', sandbox),
    html: (id) => String(need(id).innerHTML),
    text: (id) => plain(need(id).innerHTML),
    /** Every status line inside an element: [{line, verdict}] */
    lines(id) {
      const out = [];
      const re = /<span class="formula">([\s\S]*?)<\/span>\s*<span class="verdict[^"]*">([\s\S]*?)<\/span>/g;
      let m;
      const h = api.html(id);
      while ((m = re.exec(h))) out.push({ line: plain(m[1]), verdict: plain(m[2]) });
      return out;
    },
    count: (id, verdict) => api.lines(id).filter((v) => v.verdict === verdict).length,
    /** Number of elements with a class inside an element (e.g. printed report pages). */
    countClass: (id, cls) => (api.html(id).match(new RegExp('class="(?:[^"]*\\s)?' + cls + '(?:\\s[^"]*)?"', 'g')) || []).length,
    /** Headline result cards of the glass calculator as plain text. */
    cards(id) {
      const out = [];
      const re = /<div class="result-card">([\s\S]*?)<\/div>\s*<\/div>/g;
      let m;
      const h = api.html(id);
      while ((m = re.exec(h))) out.push(plain(m[1]));
      return out;
    },
    visible: (id) => need(id).style.display !== 'none',
    active: (id) => need(id).classList.contains('active'),
  };
  return api;
}

// ------------------------------------------------------------------------------------------
// independent continuous-beam solver (three-moment equation; prismatic; simple supports)
// ------------------------------------------------------------------------------------------
function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * spans: [L1..Ln]; w: uniform load on each span; pt: optional [{span, a, P}] with a measured from
 * the left support of that span. Returns support moments (hogging negative), support reactions,
 * and the largest |M| and |V| found along the beam.
 */
function continuousBeam(spans, w, pt) {
  const n = spans.length;
  pt = pt || [];
  // Right-hand-side terms of the three-moment equation written at a support, 6 A xbar / L per span:
  //   uniform load: w L^3 / 4 for the span on either side;
  //   point load P at a from the span's left support (b = L - a): P a (L^2 - a^2)/L when the span is
  //   on the left of the support (termL), P b (L^2 - b^2)/L when it is on the right (termR).
  const termL = (i) => {
    let t = w[i] * Math.pow(spans[i], 3) / 4;
    pt.filter((p) => p.span === i).forEach((p) => { t += p.P * p.a * (spans[i] ** 2 - p.a ** 2) / spans[i]; });
    return t;
  };
  const termR = (i) => {
    let t = w[i] * Math.pow(spans[i], 3) / 4;
    pt.filter((p) => p.span === i).forEach((p) => { const b = spans[i] - p.a; t += p.P * b * (spans[i] ** 2 - b ** 2) / spans[i]; });
    return t;
  };
  const M = new Array(n + 1).fill(0);
  if (n > 1) {
    const m = n - 1;
    const A = Array.from({ length: m }, () => new Array(m).fill(0));
    const b = new Array(m).fill(0);
    for (let k = 1; k <= m; k++) {
      const r = k - 1;
      if (k - 1 >= 1) A[r][r - 1] = spans[k - 1];
      A[r][r] = 2 * (spans[k - 1] + spans[k]);
      if (k + 1 <= m) A[r][r + 1] = spans[k];
      b[r] = -(termL(k - 1) + termR(k));
    }
    solve(A, b).forEach((v, i) => { M[i + 1] = v; });
  }
  const R = new Array(n + 1).fill(0);
  const Vl = [];
  for (let i = 0; i < n; i++) {
    const L = spans[i];
    let vl = w[i] * L / 2 + (M[i + 1] - M[i]) / L;
    let vr = w[i] * L / 2 - (M[i + 1] - M[i]) / L;
    pt.filter((p) => p.span === i).forEach((p) => { vl += p.P * (L - p.a) / L; vr += p.P * p.a / L; });
    Vl.push(vl);
    R[i] += vl; R[i + 1] += vr;
  }
  let maxPos = 0, maxNeg = 0, maxV = 0;
  for (let i = 0; i < n; i++) {
    const L = spans[i], N = 2000;
    for (let j = 0; j <= N; j++) {
      const x = L * j / N;
      let mm = M[i] + Vl[i] * x - w[i] * x * x / 2;
      let v = Vl[i] - w[i] * x;
      pt.filter((p) => p.span === i).forEach((p) => { if (x > p.a) { mm -= p.P * (x - p.a); v -= p.P; } });
      if (mm > maxPos) maxPos = mm;
      if (mm < maxNeg) maxNeg = mm;
      if (Math.abs(v) > maxV) maxV = Math.abs(v);
    }
  }
  return { M, R, maxPos, maxNeg, maxAbsM: Math.max(maxPos, -maxNeg), maxV };
}

/** Envelope over every loaded / unloaded pattern of a unit uniform load on n equal unit spans. */
function patternEnvelope(n) {
  let maxAbsM = 0, maxR = 0, maxV = 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    const w = Array.from({ length: n }, (_, i) => ((mask >> i) & 1));
    const r = continuousBeam(new Array(n).fill(1), w);
    maxAbsM = Math.max(maxAbsM, r.maxAbsM);
    maxV = Math.max(maxV, r.maxV);
    r.R.forEach((x) => { maxR = Math.max(maxR, x); });
  }
  return { maxAbsM, maxR, maxV };
}

/** Largest support reaction of a rail on n equal spans L: w on every span, and one load P placed anywhere. */
function railSupportDemand(n, L, w, P) {
  const all = continuousBeam(new Array(n).fill(L), new Array(n).fill(w));
  let RP = 0;
  for (let s = 0; s < n; s++) for (let j = 0; j <= 200; j++) {
    const a = Math.min(Math.max(L * j / 200, 1e-9), L - 1e-9);
    continuousBeam(new Array(n).fill(L), new Array(n).fill(0), [{ span: s, a, P }]).R.forEach((x) => { RP = Math.max(RP, x); });
  }
  return { Rw: Math.max(...all.R), RP, total: n * w * L, sum: all.R.reduce((a, b) => a + b, 0) };
}

// Published form of the velocity pressure exposure coefficient with the constants stated in the
// repository's METHODOLOGY.md (alpha, zg in ft). The constants are a PE REVIEW item, not verified here.
const KZ_CONST = { B: [7.5, 3280], C: [9.8, 2460], D: [11.5, 1935] };
const kz = (z, e) => 2.41 * Math.pow(Math.max(z, 15) / KZ_CONST[e][1], 2 / KZ_CONST[e][0]);

module.exports = { load, plain, PASS, FAIL, DEMAND, continuousBeam, patternEnvelope, railSupportDemand, kz, KZ_CONST };
