// Review 12 regression tests — aluminum fence & railing wind check (fence-wind-calc/index.html).
// Run:  node --test fence-wind-calc/tests/review12.test.cjs
// No dependencies, no network. All inputs are synthetic.
//
// "regression" tests fail on windcalculations.com@2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and pass with the
// Review 12 corrections; "control" tests pass on both.
//
// Independent references used here (none is this tool's own output, another calculator, a README or a playbook):
//   * statics written out in each test (free bodies), and the continuous-beam solver in harness.cjs;
//   * Kz = 2.41 (max(z, 15)/zg)^(2/alpha) with the constants stated in METHODOLOGY.md. The constants
//     themselves are a PE REVIEW item; the tests only check that the page evaluates that form at the
//     height it says it uses.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const vm = require('vm');
const h = require('./harness.cjs');

const DIR = process.env.REVIEW12_FENCE_DIR || path.join(__dirname, '..');
const TOOL = path.join(DIR, 'index.html');
const { PASS, FAIL, DEMAND } = h;

const near = (got, want, rel, what) =>
  assert.ok(Math.abs(got - want) <= rel * Math.max(1, Math.abs(want)), `${what}: got ${got}, expected ${want}`);
const anchorLines = (c) => c.lines('report').filter((v) => /Tension \/ anchor|Shear \/ anchor|Interaction/.test(v.line));
const plateLine = (c) => c.lines('report').find((v) => /thickness/i.test(v.line));

// ---------------------------------------------------------------------------------------------
// 1. Base plate thickness used one anchor's tension across the whole plate width
// ---------------------------------------------------------------------------------------------
test('regression: base plate resists the whole tension row — guard preset, 4 anchors, 2 in tension, a = 3.5 in, plate 0.25 x 5.0 in', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'guard');                                   // one click on the built-in preset
  const d = c.form(), R = c.compute();
  const nt = Math.round(d.a_nt);
  const Fb = d.fbfac * d.fty * 1000;                          // psi — the page's own allowable basis (0.75 x 35 ksi)
  const arm = Math.max(0.25, d.a_sp / 2 - d.post_sec.H / 2);  // in — anchor line to post face (0.75 in)
  // Free body of the plate at the post face: M = (nt x T) x arm ; S = B t^2 / 6
  const tHand = Math.sqrt(6 * nt * R.anchor.T * arm / (Fb * d.bp_w));
  near(tHand, 0.2924, 2e-3, 'hand required thickness (in)');
  near(R.anchor.bp_treq, tHand, 1e-6, 'page required plate thickness (in)');
  assert.equal(plateLine(c).verdict, FAIL, `0.292 in required > 0.25 in provided must not be reported as satisfactory: "${plateLine(c).line}"`);
});

test('regression: base plate, wind only — EMS default at eps = 0.30, V = 185 mph needs 0.254 in > 0.25 in', () => {
  const c = h.load(TOOL);
  c.setMany({ f_eps: 0.30, f_V: 185 });
  const d = c.form(), R = c.compute();
  const tHand = Math.sqrt(6 * Math.round(d.a_nt) * R.anchor.T * Math.max(0.25, d.a_sp / 2 - d.post_sec.H / 2) / (d.fbfac * d.fty * 1000 * d.bp_w));
  near(tHand, 0.2542, 2e-3, 'hand required thickness (in)');
  assert.equal(plateLine(c).verdict, FAIL);
});

test('control: one anchor in tension — page plate thickness equals the hand value', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'guard'); c.set('f_a_nt', 1);
  const d = c.form(), R = c.compute();
  const tHand = Math.sqrt(6 * 1 * R.anchor.T * Math.max(0.25, d.a_sp / 2 - d.post_sec.H / 2) / (d.fbfac * d.fty * 1000 * d.bp_w));
  near(R.anchor.bp_treq, tHand, 1e-6, 'required plate thickness (in)');
});

// ---------------------------------------------------------------------------------------------
// 2. Rail continuity coefficients
// ---------------------------------------------------------------------------------------------
test('regression: rail wind moment and shear are not below elastic continuous-beam values for 1 to 6 equal spans', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const c = h.load(TOOL);
    c.set('f_spans', n);
    const d = c.form(), R = c.compute();
    const w = (R.wind.qwind / 144) * d.railTrib;              // lb/in
    const ind = h.continuousBeam(new Array(n).fill(1), new Array(n).fill(1));
    const cM = R.rail.M_wind / (w * d.L * d.L), cV = R.rail.V_wind / (w * d.L);
    assert.ok(cM >= ind.maxAbsM - 1e-9, `${n} span(s): page M = ${cM.toFixed(4)} wL^2 is below the elastic value ${ind.maxAbsM.toFixed(4)} wL^2`);
    assert.ok(cV >= ind.maxV - 1e-9, `${n} span(s): page V = ${cV.toFixed(4)} wL is below the elastic value ${ind.maxV.toFixed(4)} wL`);
    assert.ok(cM <= 0.125 + 1e-9, `${n} span(s): coefficient above wL^2/8`);
  }
});

test('regression: two spans is not treated as three — M = wL^2/8 exactly', () => {
  const c = h.load(TOOL);
  c.set('f_spans', 2);
  const d = c.form(), R = c.compute();
  const w = (R.wind.qwind / 144) * d.railTrib;
  near(R.rail.M_wind, 0.125 * w * d.L * d.L, 1e-9, 'two-span rail wind moment (in-lb)');
});

test('regression (PE decision): 50 plf on a continuous rail covers every loaded-span pattern', () => {
  // Conservative choice made in the correction and flagged for PE review. If the PE rules that
  // partial loading need not be considered for the guard line load, relax only this test.
  for (const n of [1, 2, 3, 4, 5]) {
    const c = h.load(TOOL);
    c.set('f_type', 'guard'); c.set('f_spans', n);
    const d = c.form(), R = c.compute();
    const w50 = d.q50 / 12;
    const pat = h.patternEnvelope(n);
    assert.ok(R.rail.M_50 / (w50 * d.L * d.L) >= pat.maxAbsM - 1e-9, `${n} span(s): 50 plf moment below worst-pattern ${pat.maxAbsM.toFixed(4)} wL^2`);
    assert.ok(R.rail.V_50 / (w50 * d.L) >= pat.maxV - 1e-9, `${n} span(s): 50 plf shear below worst-pattern ${pat.maxV.toFixed(4)} wL`);
  }
});

test('regression: 200 lb placed next to a support — rail shear is P, not P/2', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'guard');
  assert.equal(c.compute().rail.V_200, c.form().P200);
});

// ---------------------------------------------------------------------------------------------
// 3. Missing / zero inputs produced zero-demand "[Satisfactory]" reports
// ---------------------------------------------------------------------------------------------
const mustBeBlocked = (c, what) => {
  assert.equal(c.count('report', PASS), 0, `${what}: no check may be reported satisfactory`);
  assert.match(c.text('report'), /INPUT INCOMPLETE/, `${what}: the report itself (the part that prints) must say why`);
  assert.doesNotMatch(c.text('liveResult'), /interaction=\d|Fb=\d/, `${what}: the live result must not keep earlier numbers`);
};
test('regression: blank post spacing does not yield an all-satisfactory report', () => {
  const c = h.load(TOOL); c.set('f_L', ''); mustBeBlocked(c, 'post spacing blank');
});
test('regression: post spacing = 0', () => { const c = h.load(TOOL); c.set('f_L', 0); mustBeBlocked(c, 'L = 0'); });
test('regression: blank wind speed clears the live result as well as the report', () => {
  const c = h.load(TOOL); c.set('f_V', ''); mustBeBlocked(c, 'V blank');
});
test('regression: anchor spacing = 0 is rejected rather than printed as "Infinity lb"', () => {
  const c = h.load(TOOL); c.set('f_a_sp', 0); mustBeBlocked(c, 'a = 0');
  assert.doesNotMatch(c.text('report'), /Infinity|NaN/);
});
test('regression: more anchors in tension than anchors (nt = 8, n = 4) is rejected', () => {
  const c = h.load(TOOL); c.set('f_a_nt', 8); mustBeBlocked(c, 'nt > n');
});
test('regression: custom section with blank A / I / S is rejected, not silently replaced by 0.01', () => {
  const c = h.load(TOOL);
  c.set('f_post_sec', 'Custom User Input...');
  c.setMany({ f_post_c_A: '', f_post_c_I: '', f_post_c_S: '' });
  mustBeBlocked(c, 'custom section blank');
  assert.doesNotMatch(c.text('report'), /A=0\.01 in/);
});
test('regression: an extreme entry (post spacing 1e9 in) cannot stall or break the page', () => {
  const c = h.load(TOOL);
  assert.doesNotThrow(() => c.set('f_L', '1e9'));
  assert.match(c.text('report'), /1000000000/, 'the report shown belongs to the current input');
});
test('regression: if the calculation fails, the report says so and keeps no earlier status', () => {
  const c = h.load(TOOL);
  assert.ok(c.count('report', PASS) > 0);
  vm.runInContext('computeAll = function(){ throw new Error("synthetic failure"); };', c.ctx);
  assert.doesNotThrow(() => c.set('f_V', 150));
  assert.match(c.text('report'), /CALCULATION ERROR/);
  assert.equal(c.lines('report').length, 0, 'no status line from the earlier run may remain');
});
test('control: complete default inputs produce the full six-page report', () => {
  const c = h.load(TOOL);
  assert.equal(c.errors.length, 0);
  assert.equal(c.countClass('report', 'report-page'), 6);
  assert.ok(c.count('report', PASS) >= 8);
  assert.doesNotMatch(c.text('report'), /INPUT INCOMPLETE|CALCULATION ERROR/);
});

// ---------------------------------------------------------------------------------------------
// 4. Anchors reported satisfactory against unsourced defaults, with an ESR attribution
// ---------------------------------------------------------------------------------------------
test('regression: with no capacity source the anchors are demand-only and nothing is attributed to an ESR', () => {
  const c = h.load(TOOL);
  const lines = anchorLines(c);
  assert.ok(lines.length >= 2, 'anchor demand lines are still shown');
  assert.ok(lines.every((v) => v.verdict === DEMAND), `anchor lines must be demand only: ${JSON.stringify(lines)}`);
  assert.match(c.text('report'), /ANCHOR CAPACITY NOT VERIFIED/);
  assert.doesNotMatch(c.text('report'), /are per the manufacturer ESR/);
});
test('regression: changing the substrate never leaves a claim that the allowables match it', () => {
  const c = h.load(TOOL);
  if (c.has('f_anchorSource')) c.set('f_anchorSource', 'SYNTHETIC-ESR-0000 Table 3');
  for (const s of ['Grout-filled CMU', 'Steel embed']) {
    c.set('f_substrate', s);
    assert.doesNotMatch(c.text('report'), /per the manufacturer ESR for the substrate/);
    assert.match(c.text('report'), /not used in any calculation/i, 'the report says the substrate entry is descriptive only');
  }
});
test('regression: no inert safety-factor field — an anchor Omega input, if present, must change the result', () => {
  const c = h.load(TOOL);
  if (!c.has('f_a_omega')) return;                            // field removed: nothing can mislead
  if (c.has('f_anchorSource')) c.set('f_anchorSource', 'SYNTHETIC-ESR-0000 Table 3');
  const before = c.compute().anchor.inter;
  c.set('f_a_omega', 4);                                      // 2.0 -> 4.0
  assert.notEqual(c.compute().anchor.inter, before, 'the anchor Omega field is displayed but has no effect on any result');
});
test('regression: with a source entered the comparison is made and the source is printed', () => {
  const c = h.load(TOOL);
  c.set('f_eps', 0.30);                                       // the pinned default solidity -> T = 704 lb
  c.set('f_anchorSource', 'SYNTHETIC-ESR-0000 Table 3');
  const R = c.compute(), d = c.form();
  near(R.anchor.T, 704.10, 1e-4, 'tension per anchor (lb)');
  near(R.anchor.inter, Math.pow(R.anchor.T / d.a_T, 2) + Math.pow(R.anchor.Va / d.a_V, 2), 1e-12, 'interaction');
  const lines = anchorLines(c);
  assert.equal(lines.length, 3);
  assert.ok(lines.every((v) => v.verdict === PASS));
  assert.match(c.text('report'), /SYNTHETIC-ESR-0000 Table 3/);
});

// ---------------------------------------------------------------------------------------------
// 5. Wind basis: no elevation input, solidity below the page's own estimate, flags lost in print
// ---------------------------------------------------------------------------------------------
test('regression: an elevated guard is evaluated at its own height — base at 100 ft, Exposure C', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'guard');
  const q0 = c.compute().wind.qwind;
  c.set('f_z', 100);
  const d = c.form(), R = c.compute();
  const zTop = 100 + d.H / 12;                                // 103.5 ft, top of member
  near(R.wind.kz, h.kz(zTop, 'C'), 1e-9, 'Kz at top of member');
  near(R.wind.qwind / q0, h.kz(zTop, 'C') / h.kz(15, 'C'), 1e-9, 'pressure ratio to the at-grade value (1.483)');
  assert.match(c.text('report'), /103\.5/, 'the height used is printed');
});
test('regression: guard / balcony type left at grade is flagged in the printed report', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'guard');
  assert.match(c.text('report'), /evaluated at grade/i);
});
test('control: at grade Kz is the 15 ft value in every exposure', () => {
  for (const e of ['B', 'C', 'D']) {
    const c = h.load(TOOL);
    c.set('f_exp', e);
    near(c.compute().wind.kz, h.kz(15, e), 1e-9, `Kz(15 ft, Exp ${e})`);
  }
});
test('regression: default solidity is not below the solidity of the default geometry, and a lower entry is flagged in print', () => {
  const c = h.load(TOOL);
  const d = c.form();
  const eps = (d.post_sec.H * d.H + d.nrails * d.rail_sec.H * d.L + Math.floor(d.L / d.vert_sp) * d.vert_w * d.H) / (d.L * d.H);
  near(eps, 0.3512, 1e-3, 'solid/gross from the default geometry');
  assert.ok(d.eps >= eps - 1e-9, `default eps ${d.eps} is below the geometry's ${eps.toFixed(4)}`);
  c.set('f_eps', 0.30);
  assert.match(c.text('report'), /below the solidity estimated/i);
});
test('regression: the taller-than-6-ft fence note is inside the printed report, not only in the hidden form panel', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'fence'); c.set('f_H', 96);
  assert.match(c.text('report'), /6 ft/);
  assert.match(c.text('report'), /Taller fences/i);
});
test('regression: the reduced ("triangular") post wind option is flagged in the printed report', () => {
  const c = h.load(TOOL);
  c.set('f_windk', 3);
  assert.match(c.text('report'), /Reduced post wind moment/i);
});

// ---------------------------------------------------------------------------------------------
// Controls: right at the pinned commit and must stay right
// ---------------------------------------------------------------------------------------------
test('control: post statics — V = q L H, M = V H/2, T = M/(nt a) - Pz/n', () => {
  const c = h.load(TOOL);
  const d = c.form(), R = c.compute();
  const V = (R.wind.qwind / 144) * d.L * d.H;
  near(R.post.V_wind, V, 1e-9, 'post wind shear (lb)');
  near(R.post.M_wind, V * d.H / 2, 1e-9, 'post base moment (in-lb)');
  near(R.anchor.T, R.post.M / (Math.round(d.a_nt) * d.a_sp) - R.anchor.Pz / d.a_n, 1e-9, 'tension per anchor (lb)');
});
test('control: spacing varied at a fixed 240 in run — interior post tributary is L and the run total is q H x run', () => {
  for (const L of [240, 120, 80, 60, 48, 40, 30]) {
    const c = h.load(TOOL);
    c.set('f_L', L);
    const d = c.form(), R = c.compute();
    const n = 240 / L;
    near((n - 1) * R.post.V_wind + 2 * (R.post.V_wind / 2), (R.wind.qwind / 144) * 240 * d.H, 1e-9, `L=${L}: sum of post shears (lb)`);
  }
});
test('control: guard point vs line load on the post cross at L = P/w = 48 in', () => {
  const gov = (L) => { const c = h.load(TOOL); c.set('f_type', 'guard'); c.set('f_L', L); const R = c.compute(); return [R.post.M, R.post.M_200, R.post.M_50]; };
  let [M, M200, M50] = gov(47); assert.equal(M, M200); near(M200, 200 * 42, 1e-12, 'P x H'); near(M50, 50 * (47 / 12) * 42, 1e-12, 'w L H');
  [M, M200, M50] = gov(49); assert.equal(M, M50); near(M50, 50 * (49 / 12) * 42, 1e-12, 'w L H');
});
test('control: re-selecting the EMS pool preset restores its geometry, embedment and anchor entries', () => {
  const c = h.load(TOOL);
  c.setMany({ f_H: 60, f_L: 72, f_a_L: 1, f_a_T: 500, f_a_V: 400, f_a_d: 0.5 });
  c.set('f_type', 'guard');
  c.set('f_type', 'ems_pool');
  const d = c.form();
  assert.deepEqual([d.H, d.L, d.a_L, d.a_T, d.a_V, d.a_d], [53, 50, 2.75, 1150, 980, 0.25]);
});
test('control: the harness solver reproduces closed-form statics (1/8, 5/4, 1/10, 3/28; PL/4; 3PL/32)', () => {
  let r = h.continuousBeam([1, 1], [1, 1]);
  near(r.M[1], -1 / 8, 1e-12, '2-span M_B'); near(r.R[1], 10 / 8, 1e-12, '2-span R_B'); near(r.R[0] + r.R[1] + r.R[2], 2, 1e-12, 'sum R = load');
  r = h.continuousBeam([1, 1, 1], [1, 1, 1]); near(r.M[1], -0.1, 1e-12, '3-span M_B'); near(r.R[1], 1.1, 1e-12, '3-span R_B');
  r = h.continuousBeam([1, 1, 1, 1], [1, 1, 1, 1]); near(r.M[1], -3 / 28, 1e-12, '4-span M_B'); near(r.maxV, 17 / 28, 1e-9, '4-span V');
  r = h.continuousBeam([1], [0], [{ span: 0, a: 0.5, P: 1 }]); near(r.maxAbsM, 0.25, 1e-6, 'PL/4');
  r = h.continuousBeam([1, 1], [0, 0], [{ span: 0, a: 0.5, P: 1 }]); near(r.M[1], -3 / 32, 1e-12, '2-span point M_B');
});

// ---------------------------------------------------------------------------------------------
// Saved files, deflection and alloy
// ---------------------------------------------------------------------------------------------
const loadFile = (c, saved) => {
  c.ctx.FileReader = function FileReader() { this.readAsText = () => this.onload({ target: { result: JSON.stringify(saved) } }); };
  c.ctx.loadState({});
};
test('regression: a file saved by an earlier version does not inherit the previous job\'s elevation or anchor source', () => {
  const c = h.load(TOOL);
  c.setMany({ f_z: 100, f_anchorSource: 'SYNTHETIC ESR FOR ANOTHER JOB' });
  loadFile(c, { fields: { project: 'Old job', H: '53', L: '50' } });
  assert.equal(c.form().z, 0);
  assert.equal(String(c.form().anchorSource || ''), '');
  assert.ok(anchorLines(c).every((v) => v.verdict === DEMAND), 'anchors must be demand-only without a source in the file');
  loadFile(c, { fields: { z: '40', anchorSource: 'SYNTHETIC SOURCE' } });
  assert.equal(c.form().z, 40); assert.equal(c.form().anchorSource, 'SYNTHETIC SOURCE');
});
test('regression: guard post deflection uses the larger of 200 lb and 50 plf x post spacing', () => {
  for (const L of [36, 96]) {
    const c = h.load(TOOL);
    c.set('f_type', 'guard'); c.set('f_L', L);
    const d = c.form(), R = c.compute(), EI = 10100 * 1000 * R.post.I_used;
    const P = Math.max(200, 50 * L / 12);
    near(R.post.defl, R.post.V_wind * d.H ** 3 / (8 * EI) + P * d.H ** 3 / (3 * EI), 1e-9, `L = ${L} in: post deflection (in)`);
  }
});
test('regression: choosing 6063 also changes the shear yield, and choosing 6061 restores it', () => {
  const c = h.load(TOOL);
  c.set('f_alloy', '6063'); assert.equal(c.form().fsy, 15);
  c.set('f_alloy', '6061'); assert.equal(c.form().fsy, 24);
});
test('regression: a loaded file with an unlisted deflection limit gives no report instead of L/0', () => {
  const c = h.load(TOOL);
  loadFile(c, { fields: { defl: '0' } });
  mustBeBlocked(c, 'deflection limit 0');
});
