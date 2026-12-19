// Review 06 regression tests — nationwide wind speed tool.
// Run:  node --test wind-speed-tool/tests/review06.test.cjs
// No dependencies, no network. All locations are synthetic public points.
//
// Every "regression" test fails on windcalculations.com@2d74e975922ef3dbfed9ff4f1620af5731f2dfe7
// and passes with the Review 06 corrections. "control" tests pass on both.
//
// Independent reference values: ASCE's public GIS services, raster identify, retrieved 2026-12-18
// (https://gis.asce.org/arcgis/rest/services/ASCE722/<service>/MapServer/identify), mph unless noted.
// They are test fixtures, not design values.
//   Gulfport MS 30.367,-89.093   RC I 142.50   RC II 155.64   RC III 166.69   RC IV 175.73
//                                (the SI service w2022_Tile_RC_IV_SI returns 78.56 = metres per second)
//   Key West FL 24.5551,-81.78   RC II 175.98; SI service RC IV 89.41 m/s (= 200.0 mph)
//   Toronto ON  43.6532,-79.3832 RC II "NoData"
//   Guam        13.4757,144.7489 RC I 180, RC III 210; the RC II service has no Guam raster
//   RC II at the other points: see ASCE_RC2 below.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./harness.cjs');

const ROOT = process.env.REVIEW06_WIND_TOOL_DIR || path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public', 'nationwide-wind-tool.html');
const TEMPLATE = path.join(ROOT, 'source', 'nationwide_template.html');
const BUILD = path.join(ROOT, 'source', 'build_nationwide_assets.js');
// SEAC/CPP geodata bundled with the Colorado reference tool (independent reference for the Colorado overlay)
const KMZ = path.join(ROOT, '..', 'tools', 'colorado-wind', 'colorado-gust-map.kmz');

const GULFPORT = { name: 'Gulfport MS', lat: 30.367, lng: -89.093, v: { I: 142.498718, II: 155.636642, III: 166.686203, IV: 175.732178 } };

// name, lat, lng, ASCE 7-22 Risk Category II raster value (mph)
const GULF_RC2 = [
  ['Mobile AL', 30.695, -88.040, 145.832230],
  ['Gulfport MS', 30.367, -89.093, 155.636642],
  ['Pensacola FL', 30.421, -87.217, 156.628326],
  ['Lake Charles LA', 30.227, -93.217, 128.879913],
  ['Baton Rouge LA', 30.452, -91.187, 118.702507],
  ['Hattiesburg MS', 31.327, -89.290, 125.251511],
];
const ASCE_RC2 = GULF_RC2.concat([
  ['Tallahassee FL', 30.438, -84.281, 117.821548],
  ['Key West FL', 24.5551, -81.78, 175.978073],
  ['Miami FL', 25.7743, -80.1937, 169.084671],
  ['Corpus Christi TX', 27.8, -97.4, 149.116287],
  ['Houston TX', 29.7604, -95.3698, 133.489563],
  ['Charleston SC', 32.7765, -79.9311, 146.618652],
  ['Wilmington NC', 34.23, -77.94, 143.259323],
  ['Norfolk VA', 36.8508, -76.2859, 120.159859],
  ['New York NY', 40.7128, -74.006, 115.606796],
  ['Boston MA', 42.3601, -71.0589, 115.705391],
  ['Atlanta GA', 33.749, -84.388, 104.783775],
  ['Dallas TX', 32.7767, -96.797, 105.0],
  ['Kansas City MO', 39.1, -94.58, 109.543213],
  ['Chicago IL', 41.88, -87.63, 107.060684],
  ['Billings MT', 45.7833, -108.5007, 108.597733],
  ['Salt Lake City UT', 40.7608, -111.891, 102.732964],
  ['Phoenix AZ', 33.4484, -112.074, 101.415886],
  ['Los Angeles CA', 34.0522, -118.2437, 94.544998],
  ['Seattle WA', 47.6062, -122.3321, 97.626816],
  ['Anchorage AK', 61.2181, -149.9003, 127.65],
  ['Juneau AK', 58.3019, -134.4197, 129.753799],
  ['Fairbanks AK', 64.8378, -147.7164, 110.0],
  ['Honolulu HI', 21.3069, -157.8583, 138.523239],
]);

/** RC II is the real value; the other categories are synthetic and ordered I < II < III < IV. */
const around = (v) => ({ I: v * 0.93, II: v, III: v * 1.07, IV: v * 1.12 });
/** Control mock: every service answers in mph (hides the RC IV unit defect so the other logic can be checked on both builds). */
const mphEverywhere = (v) => (svc) => v[svc === 'IV_SI' ? 'IV' : svc];
const data = () => JSON.parse(h.dataLiteral(fs.readFileSync(PUBLIC, 'utf8')));
const down = () => Promise.reject(new Error('service down'));

async function lookup(file, opts, lat, lng, label) {
  const t = await h.loadReady(file, opts);
  await t.ctx.go(lat, lng, label || null);
  await h.sleep(10);
  return t;
}

// ───────────────────────────────────────────────────────────── source / public parity
test('regression: the source template plus the embedded DATA reproduces the deployed file', () => {
  const pub = fs.readFileSync(PUBLIC, 'utf8');
  const tpl = fs.readFileSync(TEMPLATE, 'utf8');
  const json = h.dataLiteral(pub);
  const date = JSON.parse(json).generatedAt.slice(0, 10);
  // exactly what build_nationwide_assets.js buildHtml() does
  const rebuilt = tpl.replace('__GENERATED_DATE__', date).replace('__DATA__', () => json);
  assert.equal(rebuilt === pub, true, 'rebuilding from source/nationwide_template.html does not give public/nationwide-wind-tool.html');
});

test('regression: a rebuild from source does not round wind speeds to the nearest 5 mph', async () => {
  // 137.4 mph from the service must display as 137, not 135.
  for (const [file, opts] of [[PUBLIC, {}], [TEMPLATE, { dataFrom: PUBLIC }]]) {
    const t = await lookup(file, { ...opts, fetch: h.asceMock(h.realServices({ I: 127.4, II: 137.4, III: 146.6, IV: 152.4 })) }, 28.5384, -81.3789);
    assert.equal(t.text('rSpeed'), '137', path.basename(file));
  }
});

test('control: when all four services answer in mph the live Risk Category II value is displayed', async () => {
  const t = await lookup(PUBLIC, { fetch: h.asceMock(mphEverywhere({ I: 127.4, II: 137.4, III: 146.6, IV: 152.4 })) }, 28.5384, -81.3789);
  assert.equal(t.text('rSourceKind'), 'Live ASCE');
  assert.equal(t.text('rSpeed'), '137');
  assert.equal(t.text('rMapped'), '137 mph');
  assert.equal(t.text('rHurricane'), 'Yes');
  assert.equal(t.text('rWBD'), 'Yes');
});

// ───────────────────────────────────────────────────────────── Risk Category IV service units
test('regression: the Risk Category IV service is the customary (mph) service, not the SI one', () => {
  assert.doesNotMatch(data().serviceBases.RC_IV, /_SI\/MapServer$/);
  assert.match(data().serviceBases.RC_IV, /\/w2022_Tile_RC_IV\/MapServer$/);
  const build = fs.readFileSync(BUILD, 'utf8');
  const m = build.match(/RC_IV:\s*\{[^}]*?base:\s*'([^']+)'/);
  assert.ok(m, 'RC_IV service not found in build script');
  assert.doesNotMatch(m[1], /_SI\/MapServer$/);
});

test('regression: with the real ASCE answers for Gulfport the tool shows the live values', async () => {
  // Before: the RC IV answer (78.56, metres per second) failed the 85-300 check, all four answers were
  // discarded and the page showed "Local fallback" 150 mph with III-IV 165 / IV 170.
  const t = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(GULFPORT.v)) }, GULFPORT.lat, GULFPORT.lng);
  assert.equal(t.text('rSourceKind'), 'Live ASCE');
  assert.equal(t.text('rMapped'), '156 mph');
  assert.equal(t.plain('rcTable'), 'Risk Cat Basis Vult (mph) I 300-yr 142 II 700-yr 156 III 1700-yr 167 IV 3000-yr 176');
});

test('regression: one failed Risk Category does not discard the Risk Category II lookup', async () => {
  const t = await lookup(PUBLIC, { fetch: h.asceMock((svc) => (svc === 'IV' || svc === 'IV_SI' ? 'HTTP500' : GULFPORT.v[svc])) }, GULFPORT.lat, GULFPORT.lng);
  assert.equal(t.text('rSourceKind'), 'Live ASCE');
  assert.equal(t.text('rMapped'), '156 mph');
  assert.match(t.plain('rcTable'), /IV 3000-yr —$/);
});

test('regression: a metres-per-second value is never printed as mph', async () => {
  // Key West: the SI service returns 89.41 (m/s) for RC IV. Before: "IV 3000-yr 89" under "Live public ASCE 7-22 GIS".
  // (RC I and RC III here are synthetic.)
  const t = await lookup(PUBLIC, { fetch: h.asceMock((svc) => ({ I: 165, II: 175.978073, III: 188, IV: 89.407997, IV_SI: 89.407997 })[svc]) }, 24.5551, -81.78);
  assert.equal(t.text('rMapped'), '176 mph');
  assert.doesNotMatch(t.plain('rcTable'), /IV 3000-yr 89/);
  assert.match(t.plain('rcTable'), /IV 3000-yr —$/);
});

test('regression: the 1700-year row is Risk Category III, not "III-IV"', async () => {
  const t = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(GULFPORT.v)) }, GULFPORT.lat, GULFPORT.lng);
  assert.doesNotMatch(t.plain('rcTable'), /III-IV/);
  assert.match(t.plain('rcTable'), /III 1700-yr \d+ IV 3000-yr \d+/);
});

// ───────────────────────────────────────────────────────────── hurricane-prone / wind-borne debris
for (const [name, lat, lng, v] of GULF_RC2) {
  test(`regression: ${name} (${v.toFixed(1)} mph, seaward of the ASCE boundary) is hurricane-prone`, async () => {
    // Before: Hurricane-Prone "No", Wind-Borne Debris "No", green "Standard Mapped Region".
    const t = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(v))) }, lat, lng);
    assert.equal(t.text('rHurricane'), 'Yes');
    assert.equal(t.text('rWBD'), v >= 130 ? 'Yes' : 'No');
    assert.doesNotMatch(t.html('rAlert'), /Standard Mapped Region/);
    if (v >= 140) assert.doesNotMatch(t.text('rCompNote'), /apply only within hurricane-prone regions/);
  });
}

test('regression: hurricane-prone status agrees with the side of the embedded ASCE boundary everywhere', async () => {
  const t = await h.loadReady(PUBLIC, {});
  const D = data();
  assert.equal(D.hurricaneProneBoundary.length, 1);
  let line = h.decodePolyline(D.hurricaneProneBoundary[0].path, 4);
  if (line[0][0] > line[line.length - 1][0]) line = line.slice().reverse();
  const poly = line.concat([[line[line.length - 1][0], -50], [10, -50], [10, line[0][1]]]);
  const status = (lat, lng) => (typeof t.ctx.hurricaneProneStatus === 'function'
    ? t.ctx.hurricaneProneStatus(lat, lng).status
    : (t.ctx.isHurricaneProne(lat, lng) ? 'yes' : 'no'));
  let falseNegative = 0, falsePositive = 0, checked = 0;
  for (let i = 0; i <= 210; i++) {
    for (let j = 0; j <= 350; j++) {
      const la = 24 + i * 0.1, lo = -100 + j * 0.1;
      if (h.distToPolylineKm(la, lo, line) <= 6) continue; // the boundary band is reported as "verify"
      const ref = h.inPolygon(la, lo, poly);
      const got = status(la, lo);
      checked++;
      if (ref && got !== 'yes') falseNegative++;
      if (!ref && got !== 'no') falsePositive++;
    }
  }
  assert.ok(checked > 60000);
  assert.equal(falseNegative, 0, `${falseNegative} of ${checked} grid cells seaward of the boundary are not reported hurricane-prone`);
  assert.equal(falsePositive, 0, `${falsePositive} of ${checked} grid cells landward of the boundary are reported hurricane-prone`);
});

test('control: inland and unambiguous coastal points', async () => {
  const t = await h.loadReady(PUBLIC, {});
  const yes = [[25.7743, -80.1937], [29.7604, -95.3698], [32.7765, -79.9311], [36.8508, -76.2859], [21.3069, -157.8583], [18.4655, -66.1057]];
  const no = [[32.7767, -96.797], [33.749, -84.388], [42.6526, -73.7562], [39.7392, -104.9903], [34.0522, -118.2437]];
  for (const [lat, lng] of yes) assert.equal(t.ctx.isHurricaneProne(lat, lng), true, `${lat},${lng}`);
  for (const [lat, lng] of no) assert.equal(t.ctx.isHurricaneProne(lat, lng), false, `${lat},${lng}`);
});

test('regression: a point on the boundary is reported as Verify, not Yes or No', async () => {
  const D = data();
  const line = h.decodePolyline(D.hurricaneProneBoundary[0].path, 4);
  const [lat, lng] = line[Math.floor(line.length / 2)];
  const t = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(135))) }, lat, lng);
  assert.equal(t.text('rHurricane'), 'Verify');
  assert.equal(t.text('rWBD'), 'Verify');
  assert.match(t.plain('rAlert'), /Hurricane-Prone Region: Verify/);
});

test('regression: above 115 mph just landward of the mapped boundary is Verify (Tallahassee, 117.8 mph)', async () => {
  const t = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(117.821548))) }, 30.438, -84.281);
  assert.equal(t.text('rHurricane'), 'Verify');
  assert.equal(t.text('rWBD'), 'No');
});

// ───────────────────────────────────────────────────────────── no data / outside the mapped region
test('regression: "NoData" from the service means no wind speed is shown (Toronto)', async () => {
  // Before: "Mapped Wind Speed 110 mph" with a green "Standard Mapped Region" alert.
  const t = await lookup(PUBLIC, { fetch: h.asceMock(() => 'NoData') }, 43.6532, -79.3832);
  assert.equal(t.panelVisible(), false);
  assert.equal(t.isLoading(), false);
  assert.match(t.plain('inlineError'), /No ASCE 7-22 mapped wind speed here/);
  assert.doesNotMatch(t.plain('inlineError'), /\d+ mph/);
});

test('regression: empty results from the service mean no wind speed is shown (open ocean)', async () => {
  // Before: "Mapped Wind Speed 125 mph", nearest embedded contour.
  const t = await lookup(PUBLIC, { fetch: h.asceMock(() => undefined) }, 33.0, -60.0);
  assert.equal(t.panelVisible(), false);
  assert.match(t.plain('inlineError'), /No ASCE 7-22 mapped wind speed here/);
});

test('regression: Guam and American Samoa are reported as not covered, with no number', async () => {
  // Before: Guam showed 105 mph, Hurricane-Prone "No", "Standard Mapped Region", "144.7489°W"
  // (ASCE RC I there is 180 mph; the RC II service has no Guam raster).
  for (const [lat, lng, coord] of [[13.4757, 144.7489, '13.4757°N, 144.7489°E'], [-14.2756, -170.702, '14.2756°S, 170.7020°W']]) {
    const t = await lookup(PUBLIC, { fetch: h.asceMock(() => undefined) }, lat, lng);
    assert.equal(t.panelVisible(), false);
    assert.match(t.plain('inlineError'), /Location not covered by this tool/);
    assert.ok(t.plain('inlineError').includes(coord), t.plain('inlineError'));
    assert.equal(t.state.fetchCalls, 0);
  }
});

test('regression: U.S. Virgin Islands, Alaska and Hawaii show the live value', async () => {
  // Before (real service behaviour): every live lookup was discarded; USVI showed 180 mph from the fallback.
  const usvi = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(165.77))) }, 18.3419, -64.9307);
  assert.equal(usvi.text('rMapped'), '166 mph');
  assert.equal(usvi.text('rHurricane'), 'Yes');
  const ak = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(127.65))) }, 61.2181, -149.9003);
  assert.equal(ak.text('rMapped'), '128 mph');
  assert.equal(ak.text('rHurricane'), 'No');
  const hi = await lookup(PUBLIC, { fetch: h.asceMock(h.realServices(around(138.523239))) }, 21.3069, -157.8583);
  assert.equal(hi.text('rMapped'), '139 mph');
  assert.equal(hi.text('rHurricane'), 'Yes');
});

// ───────────────────────────────────────────────────────────── service unavailable
test('regression: a service that never answers times out instead of leaving the spinner on', async () => {
  const t = await h.loadReady(PUBLIC, { config: { lookupTimeoutMs: 40 }, fetch: () => new Promise(() => {}) });
  const outcome = await Promise.race([t.ctx.go(28.5384, -81.3789, null).then(() => 'settled'), h.sleep(1500).then(() => 'still pending')]);
  assert.equal(outcome, 'settled');
  assert.equal(t.isLoading(), false);
  assert.equal(t.text('rSourceKind'), 'Offline estimate');
});

test('regression: the offline estimate is never below the ASCE value at 29 check points', async () => {
  // Before (interpolation along a parallel between contour crossings): Mobile 140 (ASCE 145.8), Gulfport 150
  // (155.6), Pensacola 150 (156.6), Lake Charles 124 (128.9), Hattiesburg 122 (125.3), Honolulu 137 (138.5).
  const t = await h.loadReady(PUBLIC, { fetch: down });
  const low = [], high = [];
  for (const [name, lat, lng, v] of ASCE_RC2) {
    await t.ctx.go(lat, lng, null);
    await h.sleep(2);
    assert.equal(t.panelVisible(), true, name);
    const est = Number(t.text('rSpeed'));
    if (!(est >= v)) low.push(`${name}: ${est} < ${v}`);
    if (est - v > 25) high.push(`${name}: ${est} vs ${v}`);
  }
  assert.deepEqual(low, [], 'offline estimate below the ASCE value');
  assert.deepEqual(high, [], 'offline estimate more than 25 mph above the ASCE value');
});

test('regression: the contour interval assumed by the offline estimate matches the embedded contours', async () => {
  const t = await h.loadReady(PUBLIC, {});
  assert.equal(typeof t.ctx.contourStepAbove, 'function');
  // "Main" levels: drawn with more than 10 vertices in total (drops three isolated stubs at 125, 145, 175 mph).
  const levels = data().contours
    .filter(g => g.paths.reduce((n, p) => n + h.decodePolyline(p.path, 4).length, 0) > 10)
    .map(g => g.speed).sort((a, b) => a - b);
  assert.deepEqual(levels, [90, 95, 100, 105, 110, 115, 120, 130, 140, 150, 160, 170, 180, 200]);
  for (let i = 0; i < levels.length - 1; i++) {
    assert.ok(levels[i + 1] - levels[i] <= t.ctx.contourStepAbove(levels[i]), `gap above ${levels[i]} mph`);
  }
});

test('regression: the offline estimate is labelled unverified and invents no other Risk Categories', async () => {
  const t = await lookup(PUBLIC, { fetch: down }, GULFPORT.lat, GULFPORT.lng);
  assert.match(t.text('rMappedLbl'), /unverified/i);
  assert.match(t.plain('rAlert'), /Unverified offline estimate/);
  assert.doesNotMatch(t.html('rAlert'), /Standard Mapped Region/);
  assert.equal(t.plain('rcTable'), 'Risk Cat Basis Vult (mph) I 300-yr — II 700-yr 170 III 1700-yr — IV 3000-yr —');
  assert.doesNotMatch(t.text('rcNote'), /conversion table/);
  // an unverified speed cannot confirm a wind-borne debris region
  assert.equal(t.text('rHurricane'), 'Yes');
  assert.equal(t.text('rWBD'), 'Verify');
});

test('regression: no offline estimate far from every embedded contour', async () => {
  // service down AND far from any contour (mid-Atlantic; Puerto Rico has no embedded contours): no number
  for (const [lat, lng] of [[33.0, -40.0], [18.4655, -66.1057]]) {
    const t = await lookup(PUBLIC, { fetch: down }, lat, lng);
    assert.equal(t.panelVisible(), false, `${lat},${lng}`);
    assert.match(t.plain('inlineError'), /ASCE service unavailable/);
  }
});

// ───────────────────────────────────────────────────────────── stale response
test('regression: a slow answer for an earlier click does not replace the result of a later click', async () => {
  const A = { lat: 25.7743, lng: -80.1937 }, B = { lat: 44.9778, lng: -93.265 };
  const t = await h.loadReady(PUBLIC, {});
  t.setFetch((url) => {
    const isA = String(url).includes(encodeURIComponent(A.lng + ',' + A.lat));
    // A: Miami, real RC II/III; B: synthetic
    return h.asceMock(h.realServices(isA ? { I: 158, II: 169.084671, III: 181.417313, IV: 189.2 } : { I: 103, II: 109, III: 116, IV: 121.4 }), { delayMs: isA ? 300 : 10 })(url);
  });
  const pA = t.ctx.go(A.lat, A.lng, 'A');
  await h.sleep(30);
  const pB = t.ctx.go(B.lat, B.lng, 'B');
  await Promise.all([pA, pB]);
  await h.sleep(20);
  assert.equal(t.text('rSpeed'), '109');
  assert.match(t.plain('rLoc'), /^B /);
  assert.equal(Array.from(t.state.markers[t.state.markers.length - 1]).join(','), `${B.lat},${B.lng}`);
});

// ───────────────────────────────────────────────────────────── Colorado overlay
test('regression: City of Boulder east of Broadway uses 150 mph (Risk Category II), not 140', async () => {
  // City of Boulder publishes 140 / 150 / 160 mph east of Broadway for RC I / II / III-IV (Table 1609.3.a of its amendments to the
  // building code; verified on the City's website and a Planning Board packet, not on the codified B.R.C. 10-5-2 text).
  const t = await h.loadReady(PUBLIC, {});
  const r = t.ctx.coloradoOverlayLookup(40.015, -105.25);
  assert.equal(r.boulder.label, 'East of Broadway');
  assert.equal(r.boulder.speed, 150);
  assert.ok(r.design >= 150);
});

test('regression: the Colorado overlay contours are the SEAC/CPP KMZ 700-yr contours', () => {
  // Before: 165 mph contour up to 24.8 km from the KMZ line, 225 mph 7.2 km (east branch missing), 150 mph 4.6 km.
  const K = h.readGustMapKmz(KMZ, 700);
  const report = {};
  for (const g of data().colorado.contours) {
    const lines = g.paths.map(p => h.decodePolyline(p.path, 4));
    const kmzToTool = h.maxDeviationKm(K[g.speed], lines), toolToKmz = h.maxDeviationKm(lines, K[g.speed]);
    if (kmzToTool > 0.03 || toolToKmz > 0.03) report[g.speed] = `${kmzToTool.toFixed(2)} km / ${toolToKmz.toFixed(2)} km`;
  }
  assert.deepEqual(report, {}, 'overlay contours further than 30 m from the KMZ (KMZ->tool / tool->KMZ)');
});

test('regression: the Colorado overlay value at named points is the KMZ-based interpolation', async () => {
  // Before: Rist Canyon area 155 (KMZ-based 165.6), Niwot Ridge 201 (225), Empire 195 (212.1), Georgetown 190 (202.6).
  const K = h.readGustMapKmz(KMZ, 700);
  const t = await h.loadReady(PUBLIC, {});
  const bad = [];
  for (const [name, lat, lng] of [['Rist Canyon area', 40.60, -105.30], ['Drake', 40.4319, -105.3394], ['Poudre Park', 40.6870, -105.3070],
    ['Niwot Ridge', 40.05, -105.60], ['St. Marys', 39.8280, -105.6450], ['Empire', 39.76, -105.682], ['Georgetown', 39.7061, -105.6972],
    ['Silver Plume', 39.6961, -105.7261], ['Estes Park', 40.3772, -105.5217], ['Golden', 39.7555, -105.2211], ['Fort Collins', 40.5853, -105.0844]]) {
    const ref = h.gustMapSpeed(K, lat, lng);
    const got = t.ctx.coloradoOverlayLookup(lat, lng);
    if (!ref || !got || Math.abs(got.mapped - ref.speed) > 0.75) bad.push(`${name}: overlay ${got && got.mapped}, KMZ-based ${ref && ref.speed.toFixed(1)}`);
  }
  assert.deepEqual(bad, []);
});

test('regression: no Colorado overlay value in the strip south of the map edge', async () => {
  // 39.375 N, -105.50: only the 225 mph contour is drawn at this latitude. Before: overlay 115 mph ("East of Colorado overlay contours").
  const t = await h.loadReady(PUBLIC, {});
  assert.equal(t.ctx.coloradoOverlayLookup(39.375, -105.50), null);
  assert.ok(t.ctx.coloradoOverlayLookup(39.40, -105.50).mapped >= 150);
});

test('control: City of Boulder west of Broadway is 165 mph and governs over the ASCE raster', async () => {
  // RC II 106.68 mph is the ASCE raster value at Boulder; RC I, III, IV here are synthetic.
  const t = await lookup(PUBLIC, { fetch: h.asceMock(mphEverywhere({ I: 101, II: 106.68, III: 113, IV: 118 })) }, 40.015, -105.29);
  assert.equal(t.text('rSourceKind'), 'Live ASCE');
  assert.equal(t.text('rMapped'), '107 mph');
  assert.equal(t.text('rSpeed'), '165');
  assert.equal(t.text('rWBD'), 'No');
  assert.equal(t.text('rHurricane'), 'No');
});
