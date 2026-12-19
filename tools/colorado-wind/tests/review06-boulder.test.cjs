// Review 06 regression tests — Colorado Front Range (Boulder) wind speed tool.
// Run:  node --test tools/colorado-wind/tests/review06-boulder.test.cjs
// No dependencies, no network. All locations are synthetic public points.
//
// "regression" tests fail on windcalculations.com@2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and pass with the
// Review 06 corrections; "control" tests pass on both.
//
// Independent references used here (both are files bundled in this folder, not this tool's own output):
//   * colorado-gust-map.kmz — SEAC/CPP geodata; the "- 700yr" folder holds the Risk Category II contours.
//   * the conversion table printed in Peterka 2013 (300, 700, 1700-yr) and SEAC 2019 / 2025 (3000-yr),
//     reproduced in PUBLISHED_ROWS below.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const h = require('../../../wind-speed-tool/tests/harness.cjs');

const DIR = process.env.REVIEW06_COLORADO_DIR || path.join(__dirname, '..');
const TOOL = path.join(DIR, 'boulder-wind-tool.html');
const KMZ = path.join(DIR, 'colorado-gust-map.kmz');
const KMZ700 = h.readGustMapKmz(KMZ, 700);

//                 RC II   RC I   1700-yr  3000-yr
const PUBLISHED_ROWS = [
  [115, 105, 120, 125], [125, 120, 135, 140], [140, 130, 150, 155], [150, 140, 160, 170],
  [165, 155, 175, 185], [175, 165, 190, 195], [225, 210, 245, 255],
];
/** Linear interpolation between the published rows (independent of the tool). */
function publishedRc(v) {
  for (let i = 0; i < PUBLISHED_ROWS.length - 1; i++) {
    const a = PUBLISHED_ROWS[i], b = PUBLISHED_ROWS[i + 1];
    if (v >= a[0] && v <= b[0]) { const t = (v - a[0]) / (b[0] - a[0]); return { I: a[1] + t * (b[1] - a[1]), III: a[2] + t * (b[2] - a[2]), IV: a[3] + t * (b[3] - a[3]) }; }
  }
  throw new Error('outside table: ' + v);
}

// The tool shows whole mph and embeds coordinates to 4 decimals (about 11 m): allow 0.75 mph around the reference.
const TOL = 0.75;
const tool = () => h.load(TOOL, {});
function show(t, lat, lng) {
  const r = t.ctx.getResult(lat, lng);
  t.ctx.showResult(r, null);
  const card = t.text('rSeac');
  return { r, card, value: /^\d+ mph$/.test(card) ? Number(card.replace(' mph', '')) : null, design: t.text('rSpeed'), note: t.text('rSeacNote'), alert: t.plain('rAlert'), table: t.plain('rcTable') };
}
/** Drive the Risk Category table directly with a synthetic result (no geometry involved). */
function tableFor(t, speed) {
  t.ctx.showResult({ seac: { speed, covered: true, interpolated: true, note: 'synthetic' }, boulder: null, designSpeed: speed, source: 'synthetic', isSWR: true, lat: 40.0, lng: -105.3, covered: true }, null);
  const n = t.plain('rcTable').match(/-yr (\d+(?:\.\d+)?)/g).map(x => Number(x.replace('-yr ', '')));
  return { I: n[0], II: n[1], III: n[2], IV: n[3] };
}

// name, lat, lng
const NAMED = [
  ['Rist Canyon area', 40.60, -105.30], ['Drake', 40.4319, -105.3394], ['Glen Haven', 40.4539, -105.4489], ['Poudre Park', 40.6870, -105.3070],
  ['Pinewood Springs', 40.27, -105.36], ['Estes Park', 40.3772, -105.5217], ['Niwot Ridge', 40.05, -105.60], ['St. Marys', 39.8280, -105.6450],
  ['Empire', 39.76, -105.682], ['Georgetown', 39.7061, -105.6972], ['Silver Plume', 39.6961, -105.7261], ['Nederland', 39.9614, -105.5108],
  ['Evergreen', 39.6333, -105.3172], ['Golden', 39.7555, -105.2211], ['Lakewood', 39.74, -105.08], ['Fort Collins', 40.5853, -105.0844],
  ['Boulder east of Broadway', 40.015, -105.25], ['Boulder west of Broadway', 40.015, -105.29],
];

// ───────────────────────────────────────────────────────────── contour geometry
test('regression: the embedded contours are the SEAC/CPP KMZ 700-yr contours', () => {
  // Before: 165 mph contour up to 24.8 km from the KMZ line (corner at 40.75 N dropped), 225 mph 7.2 km
  // (east branch dropped), 150 mph 4.6 km, 125 mph 2.8 km.
  const html = fs.readFileSync(TOOL, 'utf8');
  const C = JSON.parse(html.match(/const C = (\{[\s\S]*?\n\});/)[1].replace(/(\d+):/g, '"$1":'));
  assert.deepEqual(Object.keys(C).map(Number), Object.keys(KMZ700).map(Number));
  const report = {};
  for (const s of Object.keys(KMZ700)) {
    const kmzToTool = h.maxDeviationKm(KMZ700[s], [C[s]]);
    const toolToKmz = h.maxDeviationKm([C[s]], KMZ700[s]);
    if (kmzToTool > 0.03 || toolToKmz > 0.03) report[s] = `${kmzToTool.toFixed(2)} km / ${toolToKmz.toFixed(2)} km`;
  }
  assert.deepEqual(report, {}, 'contours further than 30 m from the KMZ (KMZ->tool / tool->KMZ)');
});

test('regression: the value at named points is the KMZ-based interpolation, to the nearest 1 mph', () => {
  // Before: Rist Canyon area 155 (KMZ-based 165.6), Drake 160 (167.1), Poudre Park 160 (165.9), Niwot Ridge 200 (225),
  // Empire 195 (212.1), Georgetown 190 (202.6), Silver Plume 195 (208.6), St. Marys 205 (216.9).
  const t = tool();
  const bad = [];
  for (const [name, lat, lng] of NAMED) {
    const ref = h.gustMapSpeed(KMZ700, lat, lng);
    assert.ok(ref, name);
    const got = show(t, lat, lng).value;
    if (got === null || Math.abs(got - ref.speed) > TOL) bad.push(`${name}: tool ${got}, KMZ-based ${ref.speed.toFixed(1)}`);
  }
  assert.deepEqual(bad, []);
});

test('regression: across the map the value never falls below the KMZ-based interpolation', () => {
  const t = tool();
  let checked = 0, low = 0, high = 0, coverage = 0, worst = 0;
  for (let i = 0; i <= 80; i++) {
    for (let j = 0; j <= 113; j++) {
      const lat = +(39.40 + i * 0.02).toFixed(2), lng = +(-106.04 + j * 0.01).toFixed(2);
      const ref = h.gustMapSpeed(KMZ700, lat, lng);
      const got = show(t, lat, lng).value;
      if ((ref === null) !== (got === null)) {
        // a grid point that sits on a contour (within about 25 m) may fall on either side of it
        const onContour = Object.values(KMZ700).some(lines => lines.some(l => h.lngsAtLat(l, lat).some(x => Math.abs(x - lng) < 0.0003)));
        if (!onContour) coverage++;
        continue;
      }
      if (ref === null) continue;
      checked++;
      if (got < ref.speed - TOL) { low++; worst = Math.max(worst, ref.speed - got); }
      if (got > ref.speed + TOL) high++;
    }
  }
  assert.ok(checked > 3000, String(checked));
  assert.equal(low, 0, `${low} of ${checked} grid points below the KMZ-based value (worst ${worst.toFixed(1)} mph)`);
  assert.equal(high, 0, `${high} of ${checked} grid points above the KMZ-based value`);
  assert.equal(coverage, 0, `${coverage} grid points where the tool and the KMZ disagree on whether the map covers the point`);
});

// ───────────────────────────────────────────────────────────── outside the map
test('regression: outside the Gust Map no number is shown', () => {
  // Before: Colorado Springs 115, Pueblo 115, Woodland Park 115, Miami Beach 115, Cheyenne 115, Denver 110,
  // Fort Morgan 110, Toms River NJ 110, Steamboat Springs 225 - all under "SEAC/CPP Gust Map Value (700-yr MRI)".
  const t = tool();
  const outside = [['Colorado Springs', 38.8339, -104.8214], ['Pueblo', 38.2544, -104.6091], ['Woodland Park', 38.9939, -105.0569], ['Miami Beach FL', 25.7907, -80.13],
    ['Cheyenne WY', 41.14, -104.8202], ['Denver (east of Federal Blvd)', 39.7392, -104.9903], ['Fort Morgan', 40.2503, -103.8], ['Toms River NJ', 39.9537, -74.1979],
    ['Steamboat Springs', 40.485, -106.8317]];
  for (const [name, lat, lng] of outside) {
    assert.equal(h.gustMapSpeed(KMZ700, lat, lng), null, name + ' (reference)');
    const s = show(t, lat, lng);
    assert.equal(s.card, 'No value', name);
    assert.equal(s.design, '—', name);
    assert.match(s.alert, /Outside the Gust Map/, name);
    assert.doesNotMatch(s.table, /\d{3}/, name);
  }
});

test('regression: boundary - a mountain site just south of the map edge is not given 110 mph', () => {
  // 39.40 N is inside the map; 39.375 N is in the strip where only the 225 mph contour is drawn.
  // Before: 39.375 N, -105.50 showed 110 mph with Risk Category III 120 / IV 125.
  const t = tool();
  const inside = show(t, 39.40, -105.50);
  assert.ok(inside.value >= 150, 'inside the map: ' + inside.card);
  const edge = show(t, 39.375, -105.50);
  assert.equal(edge.card, 'No value');
  assert.equal(edge.design, '—');
});

test('regression: a result west of the westernmost contour says it is an upper bound', () => {
  const t = tool();
  const s = show(t, 40.0, -106.04);
  assert.equal(s.card, '225 mph');
  assert.match(s.note, /upper bound/);
});

test('regression: inside the contours the page never says ASCE mapped values apply directly', () => {
  // A point between the 115 and 125 mph contours but east of the tool's approximate Special Wind Region line (-104.95).
  const t = tool();
  let point = null;
  for (let lat = 40.99; lat > 40.3 && !point; lat -= 0.01) {
    const x = Math.max(...KMZ700[115].flatMap(l => h.lngsAtLat(l, lat)));
    if (x > -104.935) point = [+lat.toFixed(2), +(x - 0.005).toFixed(4)];
  }
  assert.ok(point, 'no test point found');
  const s = show(t, point[0], point[1]);
  assert.ok(s.value >= 115, s.card);
  assert.doesNotMatch(s.alert, /ASCE 7-22 mapped values apply directly/);
});

// ───────────────────────────────────────────────────────────── Risk Category table
test('control: at the published contour values the table shows the published row', () => {
  const t = tool();
  for (const [v, i, iii, iv] of PUBLISHED_ROWS) assert.deepEqual(tableFor(t, v), { I: i, II: v, III: iii, IV: iv });
});

test('regression: between contour values the table is interpolated, not taken from the nearest row', () => {
  // Before: 120 -> II 115, III 120, IV 125;  145 -> II 140 or 150;  200 -> II 175, III 190, IV 195.
  const t = tool();
  for (const v of [120, 130, 132, 145, 157, 170, 200]) {
    const got = tableFor(t, v), ref = publishedRc(v);
    assert.equal(got.II, v, `the Risk Category II row must equal the site value (${v})`);
    for (const k of ['I', 'III', 'IV']) assert.ok(Math.abs(got[k] - ref[k]) <= 0.5 + 1e-9, `${v} mph: RC ${k} shows ${got[k]}, published table interpolates to ${ref[k].toFixed(1)}`);
  }
});

test('regression: the table rows say which edition they belong to', () => {
  const t = tool();
  tableFor(t, 150);
  assert.doesNotMatch(t.plain('rcTable'), /III & IV/);
  assert.match(t.plain('rcTable'), /III \(and IV under ASCE 7-10\) 1700-yr 160/);
  assert.match(t.plain('rcTable'), /IV \(ASCE 7-16 and 7-22\) 3000-yr 170/);
});

// ───────────────────────────────────────────────────────────── City of Boulder
test('regression: City of Boulder east of Broadway is 150 mph (Risk Category II), not 140', () => {
  const t = tool();
  const b = t.ctx.getBoulderLocal(40.015, -105.25);
  assert.equal(b.label, 'East of Broadway');
  assert.equal(b.speed, 150);
  assert.match(show(t, 40.015, -105.25).alert, /150 mph east of Broadway/);
});

test('control: City of Boulder west of Broadway is 165 mph and the site value is at least that', () => {
  const t = tool();
  assert.equal(t.ctx.getBoulderLocal(40.015, -105.29).speed, 165);
  const s = show(t, 40.015, -105.29);
  assert.ok(Number(s.design) >= 165, s.design);
  assert.match(s.alert, /High Wind Zone/);
});

// ───────────────────────────────────────────────────────────── build compatibility
test('control: the declarations read by build_nationwide_assets.js are still extractable', () => {
  const html = fs.readFileSync(TOOL, 'utf8');
  const c = html.match(/const C = (\{[\s\S]*?\n\});/), rc = html.match(/const RC_TABLE = (\{[\s\S]*?\n\});/), b = html.match(/const BROADWAY_LNG = ([^;]+);/);
  assert.ok(c && rc && b);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${c[0]}\n${rc[0]}\nresult = { C, RC_TABLE };`, sandbox);
  assert.equal(Number(b[1]), -105.283);
  for (const [v, i, iii, iv] of PUBLISHED_ROWS) {
    const row = sandbox.result.RC_TABLE[v];
    assert.deepEqual([row.II, row.I, row['III-IV'], row.IV], [v, i, iii, iv]);
    assert.ok(Array.isArray(sandbox.result.C[v]) && sandbox.result.C[v].length >= 2 && sandbox.result.C[v].every(p => p.length === 2 && p[0] > 39 && p[0] < 41.1 && p[1] < -104.8 && p[1] > -106.2));
  }
});
