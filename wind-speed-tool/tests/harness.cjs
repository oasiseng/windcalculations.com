// Review 06 test harness (no dependencies, Node >= 18).
// Loads the inline <script> of a wind tool HTML file into an isolated node:vm context with a
// stubbed DOM, Leaflet and fetch, so the page logic can be exercised without a browser or network.
'use strict';
const fs = require('fs');
const vm = require('vm');
const zlib = require('zlib');

function makeEl(id) {
  const cls = new Set();
  return {
    id, textContent: '', innerHTML: '', style: {}, dataset: {}, href: '', value: '', _listeners: {},
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    setAttribute() {}, appendChild() {},
  };
}

function inlineScript(html) {
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m, last = null;
  while ((m = re.exec(html))) last = m[1];
  if (!last) throw new Error('no inline script found');
  return last;
}

function dataLiteral(html) {
  const line = html.split('\n').find(l => l.startsWith('const DATA='));
  if (!line) throw new Error('no DATA line');
  const json = line.replace(/^const DATA=/, '').replace(/;\s*$/, '');
  JSON.parse(json); // data only; never evaluated as code
  return json;
}

/**
 * @param {string} htmlPath
 * @param {{fetch?: Function, config?: object, dataFrom?: string}} opts
 *   dataFrom: path of an HTML file whose embedded DATA is injected into a template (__DATA__).
 */
function load(htmlPath, opts = {}) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (opts.dataFrom) {
    const json = dataLiteral(fs.readFileSync(opts.dataFrom, 'utf8'));
    html = html.replace('__DATA__', () => json).replace('__GENERATED_DATE__', 'TEST');
  }
  const els = {};
  const docListeners = {};
  const state = { markers: [], fetchCalls: 0 };
  const chain = () => { const o = { addTo() { return o; }, on() { return o; } }; return o; };
  const L = {
    map() { return { on() {}, removeLayer() {}, setView() {}, getZoom() { return 4; } }; },
    tileLayer: chain, layerGroup: chain, polyline: chain, polygon: chain,
    marker(ll) { const o = { addTo() { state.markers.push(ll); return o; } }; return o; },
    divIcon() { return {}; },
    control: { layers() { return chain(); } },
  };
  const document = {
    readyState: 'complete',
    head: { appendChild(node) { if (node && typeof node.onload === 'function') node.onload(); } },
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    querySelector() { return null; },
    createElement() { return makeEl('created'); },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  };
  const windowObj = { WIND_TOOL_CONFIG: opts.config || {}, L, print() {} };
  const sandbox = {
    window: windowObj, document, L,
    fetch: (...a) => { state.fetchCalls++; return opts.fetch ? opts.fetch(...a) : Promise.reject(new Error('fetch not mocked')); },
    URLSearchParams, AbortController, console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Promise, Math, Number, String, JSON, Object, Array, Error, encodeURIComponent,
    alert() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(inlineScript(html), sandbox, { filename: htmlPath });
  (docListeners.DOMContentLoaded || []).forEach(fn => fn());
  const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return {
    ctx: sandbox, els, state,
    setFetch(fn) { opts.fetch = fn; },
    text: id => (els[id] ? els[id].textContent : ''),
    html: id => (els[id] ? els[id].innerHTML : ''),
    plain: id => strip(els[id] ? els[id].innerHTML : ''),
    isLoading: () => !!(els.loading && els.loading.classList.contains('on')),
    panelVisible: () => !!(els.resultPanel && els.resultPanel.style.display === 'block'),
  };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
/** The deployed page boots asynchronously; wait one macrotask before driving it. */
async function loadReady(htmlPath, opts) { const t = load(htmlPath, opts); await sleep(5); return t; }

/** Which ASCE service a request URL addresses: 'I' | 'II' | 'III' | 'IV' | 'IV_SI'. */
function serviceOf(url) {
  const u = String(url);
  if (/w2022_Tile_RC_IV_SI\//.test(u)) return 'IV_SI';
  if (/w2022_Tile_RC_IV\//.test(u)) return 'IV';
  if (/w2022_Tile_RC_III\//.test(u)) return 'III';
  if (/w2022_Tile_RC_II_new\//.test(u)) return 'II';
  if (/w2022_Tile_RC_I\//.test(u)) return 'I';
  return null;
}

/**
 * Mock of the ASCE identify endpoint. valueFor(service, lat, lng) returns a number or
 * 'NoData' (pixel value), undefined (empty results), or the string 'HTTP500'.
 */
function asceMock(valueFor, { delayMs = 0 } = {}) {
  return (url) => new Promise((resolve) => {
    const geom = (String(url).match(/geometry=([^&]+)/) || [])[1];
    const [lng, lat] = geom ? decodeURIComponent(geom).split(',').map(Number) : [NaN, NaN];
    const v = valueFor(serviceOf(url), lat, lng);
    const res = v === 'HTTP500'
      ? { ok: false, status: 500, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => (v === undefined ? { results: [] } : { results: [{ attributes: { 'Classify.Pixel Value': String(v) } }] }) };
    setTimeout(() => resolve(res), delayMs);
  });
}

/** Values the real ASCE services returned for RC IV: the customary service in mph, the SI service in m/s. */
const MPH_PER_MPS = 2.236936;
function realServices(v) { // v = {I, II, III, IV} in mph
  return (svc) => (svc === 'IV_SI' ? v.IV / MPH_PER_MPS : v[svc]);
}

function decodePolyline(str, precision = 4) {
  const f = Math.pow(10, precision); let i = 0, lat = 0, lng = 0; const pts = [];
  const next = () => { let r = 0, s = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20); return (r & 1) ? ~(r >> 1) : (r >> 1); };
  while (i < str.length) { lat += next(); lng += next(); pts.push([lat / f, lng / f]); }
  return pts;
}

/** Winding-number point-in-polygon, independent of the tool's own implementation. */
function inPolygon(lat, lng, pts) {
  let wn = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const isLeft = (b[1] - a[1]) * (lat - a[0]) - (lng - a[1]) * (b[0] - a[0]);
    if (a[0] <= lat) { if (b[0] > lat && isLeft > 0) wn++; } else if (b[0] <= lat && isLeft < 0) wn--;
  }
  return wn !== 0;
}

function distToPolylineKm(lat, lng, pts) {
  const r = Math.PI / 180, kx = 111.320 * Math.cos(lat * r), ky = 110.574;
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = (pts[i][1] - lng) * kx, ay = (pts[i][0] - lat) * ky, bx = (pts[i + 1][1] - lng) * kx, by = (pts[i + 1][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay, m = dx * dx + dy * dy;
    const t = m === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / m));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

// ───────────────────────────────────────────── Colorado Front Range Gust Map (SEAC/CPP KMZ)

/** Read one entry of a zip archive (a KMZ is a zip) with no dependencies. */
function unzipEntry(zipPath, name) {
  const buf = fs.readFileSync(zipPath);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip archive: ' + zipPath);
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bad zip central directory');
    const method = buf.readUInt16LE(off + 10), compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30), commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    if (buf.toString('utf8', off + 46, off + 46 + nameLen) === name) {
      const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
      const data = buf.subarray(start, start + compSize);
      return method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('zip entry not found: ' + name);
}

/**
 * Contours of one recurrence interval in the SEAC/CPP KMZ.
 * Returns { speed: [ line, ... ] } with line = [[lat, lng], ...]. KML coordinate order is lng,lat[,alt].
 */
function readGustMapKmz(kmzPath, years = 700) {
  const kml = unzipEntry(kmzPath, 'doc.kml').toString('utf8');
  const chunk = kml.split(/<Folder\b[^>]*>/).find(c => new RegExp('^\\s*<name>[^<]*- ' + years + 'yr\\s*</name>').test(c));
  if (!chunk) throw new Error('no ' + years + 'yr folder in ' + kmzPath);
  const body = chunk.split('</Folder>')[0];
  const out = {};
  for (const m of body.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g)) {
    const name = m[1].match(/<name>\s*(\d+)\s*mph\s*<\/name>/);
    const coords = m[1].match(/<coordinates>([\s\S]*?)<\/coordinates>/);
    if (!name || !coords) throw new Error('unexpected placemark in the ' + years + 'yr folder');
    const line = coords[1].trim().split(/\s+/).map(c => { const [lng, lat] = c.split(',').map(Number); return [lat, lng]; });
    (out[Number(name[1])] = out[Number(name[1])] || []).push(line);
  }
  return out;
}

/** Longitudes at which a polyline crosses a latitude. */
function lngsAtLat(line, lat) {
  const xs = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [la1, lo1] = line[i], [la2, lo2] = line[i + 1];
    if ((la1 >= lat && la2 <= lat) || (la1 <= lat && la2 >= lat)) {
      xs.push(Math.abs(la2 - la1) < 1e-4 ? (lo1 + lo2) / 2 : lo1 + ((lat - la1) / (la2 - la1)) * (lo2 - lo1));
    }
  }
  return xs;
}

/**
 * Independent reference for the Gust Map value at a point: contours straight from the KMZ, linear interpolation
 * between the contours on either side of the point along its parallel (the rule both tools document).
 * Returns { speed } (unrounded), { speed, upperBound:true } west of the westernmost contour, or null outside the map.
 */
function gustMapSpeed(contours, lat, lng, westLimitLng = -106.05) {
  const speeds = Object.keys(contours).map(Number).sort((a, b) => a - b);
  const crossings = [];
  let eastEdge = false;
  for (const s of speeds) {
    for (const line of contours[s]) {
      const xs = lngsAtLat(line, lat);
      if (s === speeds[0] && xs.length) eastEdge = true;
      for (const x of xs) crossings.push({ speed: s, lng: x });
    }
  }
  if (!eastEdge) return null;
  crossings.sort((a, b) => b.lng - a.lng);
  // Peterka 2013 describes the 175 mph contour as running on top of the 165 mph contour at the south end:
  // coincident crossings (within about 40 m) are ordered lower contour east.
  for (let i = 0; i < crossings.length - 1; i++) {
    if (crossings[i].lng - crossings[i + 1].lng < 0.0005 && crossings[i].speed > crossings[i + 1].speed) {
      [crossings[i], crossings[i + 1]] = [crossings[i + 1], crossings[i]];
    }
  }
  if (lng > crossings[0].lng) return null;
  if (lng < crossings[crossings.length - 1].lng) return lng >= westLimitLng ? { speed: speeds[speeds.length - 1], upperBound: true } : null;
  for (let i = 0; i < crossings.length - 1; i++) {
    const east = crossings[i], west = crossings[i + 1];
    if (lng <= east.lng && lng >= west.lng) {
      if (east.speed === west.speed || east.lng === west.lng) return { speed: east.speed };
      return { speed: east.speed + ((lng - east.lng) / (west.lng - east.lng)) * (west.speed - east.speed) };
    }
  }
  return null;
}

/** Largest distance (km) from any vertex of the lines in `from` to the nearest line in `to`. */
function maxDeviationKm(from, to) {
  let worst = 0;
  for (const line of from) for (const [lat, lng] of line) {
    worst = Math.max(worst, Math.min(...to.map(t => distToPolylineKm(lat, lng, t))));
  }
  return worst;
}

module.exports = { load, loadReady, sleep, asceMock, realServices, serviceOf, dataLiteral, decodePolyline, inPolygon, distToPolylineKm, MPH_PER_MPS,
  unzipEntry, readGustMapKmz, lngsAtLat, gustMapSpeed, maxDeviationKm };
