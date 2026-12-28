// Review 12 regression tests — preliminary glass railing calculator
// ("glass railing/glass-railing-preliminary-calculator.html").
// Run:  node --test "glass railing/tests/review12.test.cjs"
// No dependencies, no network. All inputs are synthetic.
//
// "regression" tests fail on windcalculations.com@2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and pass with the
// Review 12 corrections; "control" tests pass on both.
//
// Independent references used here (none is this tool's own output, another calculator, a README or a playbook):
//   * statics written out in each test (free bodies), and the continuous-beam solver in the shared
//     Review 12 harness (fence-wind-calc/tests/harness.cjs);
//   * Kz = 2.41 (max(z, 15)/zg)^(2/alpha) with the constants stated in METHODOLOGY.md (PE REVIEW item).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const vm = require('vm');
const h = require('../../fence-wind-calc/tests/harness.cjs');

const DIR = process.env.REVIEW12_GLASS_DIR || path.join(__dirname, '..');
const TOOL = path.join(DIR, 'glass-railing-preliminary-calculator.html');
const { PASS, FAIL, DEMAND } = h;

const near = (got, want, rel, what) =>
  assert.ok(Math.abs(got - want) <= rel * Math.max(1, Math.abs(want)), `${what}: got ${got}, expected ${want}`);
const railLines = (c) => c.lines('results').filter((v) => /^Rail support anchor/.test(v.line));
const plateLine = (c) => c.lines('results').find((v) => /Mounting plate thickness/.test(v.line));
const postBaseLines = (c) => c.lines('results').filter((v) => /^Post base anchor/.test(v.line));

// ---------------------------------------------------------------------------------------------
// 1. Rail support anchors / socket were sized for the rail's shear, not the support reaction
// ---------------------------------------------------------------------------------------------
test('regression: wall-bracket rail supports carry the largest support reaction (1 to 4 spans, L = 42 in, 50 plf / 200 lb)', () => {
  for (const n of [1, 2, 3, 4]) {
    const c = h.load(TOOL);
    c.setMany({ f_useCrossbar: true, f_useBarAnchors: true, f_barSpans: n });
    const d = c.form(), A = c.compute().bar.anchor;
    const ind = h.railSupportDemand(n, d.barL, d.q50 / 12, d.P200);
    near(ind.sum, ind.total, 1e-9, `${n} span(s): independent reactions sum to the applied load`);
    const r50 = A.cases.find((k) => k.name === '50 plf').R, r200 = A.cases.find((k) => k.name === '200 lb').R;
    assert.ok(r200 >= 0.99 * ind.RP, `${n} span(s): 200 lb placed at a support gives R = ${ind.RP.toFixed(1)} lb; page uses ${r200.toFixed(1)} lb`);
    assert.ok(r50 >= ind.Rw - 1e-6, `${n} span(s): 50 plf largest reaction = ${ind.Rw.toFixed(2)} lb; page uses ${r50.toFixed(2)} lb`);
    assert.ok(A.gov.R >= 0.99 * Math.max(ind.Rw, ind.RP), `${n} span(s): governing support reaction`);
    near(A.gov.T, A.gov.R * d.barAnchor_e / (Math.round(d.barAnchor_nt) * d.barAnchor_sp), 1e-9, 'anchor tension from R x e / (nt x a) (lb)');
  }
});

test('regression: verdict — 2 spans, allowable tension 150 lb / shear 500 lb entered: 182 lb tension must not be satisfactory', () => {
  const c = h.load(TOOL);
  c.setMany({ f_useCrossbar: true, f_useBarAnchors: true, f_barSpans: 2, f_barAnchorSource: 'SYNTHETIC-TABLE-1', f_barAnchor_T: 150, f_barAnchor_V: 500, f_barAnchor_omega: 1.0 });
  const d = c.form();
  const R = 1.25 * (d.q50 / 12) * d.barL;                     // 218.75 lb: interior support of two equal spans
  near(R * d.barAnchor_e / d.barAnchor_sp, 182.29, 1e-4, 'hand tension (lb)');
  const t = railLines(c).find((v) => /tension/.test(v.line));
  assert.equal(t.verdict, FAIL, t.line);
});

test('control: single span under 50 plf — each support takes wL/2', () => {
  const c = h.load(TOOL);
  c.setMany({ f_useCrossbar: true, f_useBarAnchors: true, f_barSpans: 1 });
  const d = c.form(), A = c.compute().bar.anchor;
  near(A.cases.find((k) => k.name === '50 plf').R, (d.q50 / 12) * d.barL / 2, 1e-12, 'R (lb)');
});

test('regression: grouted handrail socket — moment and bearing from the post reaction (preset "stand-off glass + handrail socket")', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'presidential');
  c.set('f_useBarAnchors', true);
  const d = c.form(), S = c.compute().bar.anchor;
  assert.equal(S.type, 'socket');
  const ind = h.railSupportDemand(Math.round(d.barSpans), d.barL, d.q50 / 12, d.P200);
  const Rind = Math.max(ind.Rw, ind.RP);                      // about 201 lb
  assert.ok(S.gov.R >= 0.99 * Rind, `socket reaction: page ${S.gov.R.toFixed(1)} lb, independent ${Rind.toFixed(1)} lb`);
  near(S.gov.M, S.gov.R * d.barSocket_h, 1e-9, 'socket moment R x h (in-lb)');
  // Rigid post, linear bearing over embedment L, shear R and moment R h applied at the surface:
  //   sum F: q_mean = R/L ; sum M about the surface: q_slope = 6 R (h + L/2) / L^2 ; p_max = (q_mean + q_slope)/d
  const p = 4 * S.gov.R / (d.barSocket_d * d.barSocket_L) + 6 * S.gov.M / (d.barSocket_d * d.barSocket_L * d.barSocket_L);
  near(S.gov.p, p, 1e-9, 'peak bearing pressure (psi)');
});

test('regression: socket verdict — allowable bearing 1500 psi entered: about 1.9 ksi demand must not be satisfactory', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'presidential');
  c.setMany({ f_useBarAnchors: true, f_barAnchorSource: 'SYNTHETIC GROUT BASIS', f_barSocket_fb: 1500 });
  const d = c.form(), S = c.compute().bar.anchor;
  const line = c.lines('results').find((v) => /Grouted socket bearing pressure/.test(v.line));
  assert.equal(line.verdict, FAIL, line.line);
  const Lr = S.gov.Lreq;                                      // required embedment satisfies the same free body at p = allowable
  near(4 * S.gov.R / (d.barSocket_d * Lr) + 6 * S.gov.M / (d.barSocket_d * Lr * Lr), 1500, 1e-6, 'bearing at required embedment (psi)');
  assert.ok(Lr > d.barSocket_L);
});

// ---------------------------------------------------------------------------------------------
// 2. Post mode: the post-base anchor demand was computed and never shown
// ---------------------------------------------------------------------------------------------
test('regression: post preset, post spacing 96 in — the displayed anchor demand follows the post base moment', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post'); c.set('f_postL', 96);
  const d = c.form(), R = c.compute();
  const T = R.post.M / (Math.round(d.a_nt) * d.a_sp);         // 18,484 in-lb / (2 x 4 in) = 2,310 lb
  near(T, 2310.5, 1e-4, 'hand tension per anchor (lb)');
  const lines = postBaseLines(c);
  assert.ok(lines.length >= 2, 'a post-base anchor block is rendered');
  assert.match(lines.find((v) => /tension/.test(v.line)).line, new RegExp(T.toFixed(0) + ' lb'));
  assert.match(c.cards('results')[1], new RegExp('T = ' + T.toFixed(0) + ' lb'), 'headline governing-support card');
  assert.match(c.text('warnBanner'), /differs from/i, 'post spacing vs glass tributary mismatch is flagged');
});

test('regression: verdict — same case with a source and Rn 3000 / Vn 2400 lb at omega 2: not satisfactory', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post');
  c.setMany({ f_postL: 96, f_anchorSource: 'SYNTHETIC-ESR-0000', f_a_T: 3000, f_a_V: 2400 });
  const lines = postBaseLines(c);
  assert.ok(lines.length >= 2, 'a post-base anchor block is rendered');
  const t = lines.find((v) => /tension/.test(v.line));
  assert.equal(t.verdict, FAIL, t.line);
  assert.match(c.cards('results')[2], /Interaction 2\.4/, 'headline anchor status reflects the post base');
  assert.match(c.text('warnBanner'), /interaction exceeds 1\.0/i);
});

test('control: post spacing equal to the panel width (48 in) — post-base and glass-support demands agree', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post');
  const d = c.form(), R = c.compute();
  near(R.support.govAnchor.anchor.T, R.post.M / (Math.round(d.a_nt) * d.a_sp), 1e-9, 'tension per anchor (lb)');
  near(R.post.M_wind, (R.wind.qwind / 144) * d.postL * d.postH * d.postH / 2, 1e-9, 'post wind moment (in-lb)');
  near(R.post.M_200, d.P200 * d.postH, 1e-12, 'P x H'); near(R.post.M_50, d.q50 * (d.postL / 12) * d.postH, 1e-12, 'w L H');
});

test('regression: the post preset applies wind to its structural crossbar and spans it post to post', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post');
  const d = c.form(), B = c.compute().bar;
  assert.equal(d.barMode, 'glass');
  assert.ok(B.wWind > 0, `structural crossbar wind line load is ${B.wWind} lb/in`);
  assert.equal(d.barL, d.postL, 'rail span equals post spacing');
});

// ---------------------------------------------------------------------------------------------
// 3. Rail coefficients
// ---------------------------------------------------------------------------------------------
test('regression: structural crossbar under glass wind — moment and shear not below elastic values for 1 to 6 spans', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const c = h.load(TOOL);
    c.set('f_type', 'post');                                  // preset: structural crossbar, wind path on
    c.setMany({ f_barTrib: 21, f_barSpans: n });
    const d = c.form(), B = c.compute().bar;
    const ind = h.continuousBeam(new Array(n).fill(1), new Array(n).fill(1));
    const cM = B.M_wind / (B.wWind * d.barL * d.barL), cV = B.V_wind / (B.wWind * d.barL);
    assert.ok(cM >= ind.maxAbsM - 1e-9, `${n} span(s): page M = ${cM.toFixed(4)} wL^2 < elastic ${ind.maxAbsM.toFixed(4)} wL^2`);
    assert.ok(cV >= ind.maxV - 1e-9, `${n} span(s): page V = ${cV.toFixed(4)} wL < elastic ${ind.maxV.toFixed(4)} wL`);
  }
});
test('regression (PE decision): 50 plf on a continuous rail covers every loaded-span pattern', () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const c = h.load(TOOL);
    c.setMany({ f_useCrossbar: true, f_barSpans: n });
    const d = c.form(), B = c.compute().bar;
    const pat = h.patternEnvelope(n);
    assert.ok(B.M_50 / ((d.q50 / 12) * d.barL * d.barL) >= pat.maxAbsM - 1e-9, `${n} span(s): below worst pattern ${pat.maxAbsM.toFixed(4)}`);
  }
});
test('regression: 200 lb placed next to a support — rail shear is P, not P/2', () => {
  const c = h.load(TOOL);
  c.set('f_useCrossbar', true);
  assert.equal(c.compute().bar.V_200, c.form().P200);
});

// ---------------------------------------------------------------------------------------------
// 4. Blank / zero geometry produced zero-demand "[Satisfactory]" lines
// ---------------------------------------------------------------------------------------------
const mustBeBlocked = (c, what) => {
  assert.equal(c.count('results', PASS), 0, `${what}: no check may be reported satisfactory`);
  assert.match(c.text('results'), /INPUT INCOMPLETE/, `${what}: the results say why`);
};
test('regression: post preset with blank post height', () => { const c = h.load(TOOL); c.set('f_type', 'post'); c.set('f_postH', ''); mustBeBlocked(c, 'post height blank'); });
test('regression: post preset with blank post spacing', () => { const c = h.load(TOOL); c.set('f_type', 'post'); c.set('f_postL', ''); mustBeBlocked(c, 'post spacing blank'); });
test('regression: rail check with blank span', () => { const c = h.load(TOOL); c.set('f_useCrossbar', true); c.set('f_barL', ''); mustBeBlocked(c, 'rail span blank'); });
test('regression: blank panel width', () => { const c = h.load(TOOL); c.set('f_panelW', ''); mustBeBlocked(c, 'panel width blank'); });
test('regression: anchor lever arm = 0 is rejected, not silently replaced by 0.1 in', () => { const c = h.load(TOOL); c.set('f_a_sp', 0); mustBeBlocked(c, 'a = 0'); });
test('regression: 200 lb share typed as 0 (below the field minimum) cannot switch the load case off', () => {
  const c = h.load(TOOL); c.setMany({ f_anchorSource: 'SYNTHETIC-ESR-0000', f_pointShare: 0 }); mustBeBlocked(c, 'point share 0');
});
test('regression: an extreme entry (1e9 supports per panel) cannot stall or break the page', () => {
  const c = h.load(TOOL);
  assert.doesNotThrow(() => c.set('f_supports', '1e9'));
});
test('regression: if the calculation fails, the results say so and keep no earlier status', () => {
  const c = h.load(TOOL);
  assert.ok(c.lines('results').length > 0);
  vm.runInContext('computeAll = function(){ throw new Error("synthetic failure"); };', c.ctx);
  assert.doesNotThrow(() => c.set('f_V', 150));
  assert.match(c.text('results'), /CALCULATION ERROR/);
  assert.equal(c.lines('results').length, 0, 'no status line from the earlier run may remain');
});
test('regression: complete default inputs — 2 demand-only anchor lines, 2 stand-off checks pass, the 3/8 in plate does not', () => {
  const c = h.load(TOOL);
  assert.equal(c.errors.length, 0);
  assert.equal(c.count('results', DEMAND), 2);
  assert.equal(c.count('results', PASS), 2);
  const plate = plateLine(c);
  assert.equal(plate.verdict, FAIL, plate.line);
  assert.match(plate.line, /0\.452 in/); assert.match(plate.line, /provided 0\.375 in/);
  assert.match(c.text('warnBanner'), /Mounting plate is too thin: 0\.452 in needed for the whole tension row, 0\.375 in provided/);
  assert.doesNotMatch(c.text('results'), /INPUT INCOMPLETE|CALCULATION ERROR/);
});

// ---------------------------------------------------------------------------------------------
// Controls: right at the pinned commit and must stay right
// ---------------------------------------------------------------------------------------------
test('control: no anchor source (or blanks only) — demand only, never a verdict', () => {
  for (const src of ['', '   ']) {
    const c = h.load(TOOL);
    c.set('f_anchorSource', src);
    const g = c.compute().support.govAnchor;
    assert.equal(g.anchor.hasCap, false);
    near(g.anchor.T, 200 * 42 / (2 * 4), 1e-12, 'T = P h / (nt a) = 1050 lb');
    assert.ok(c.lines('results').filter((v) => /^Anchor /.test(v.line)).every((v) => v.verdict === DEMAND));
    assert.match(c.text('results'), /ANCHOR CAPACITY NOT VERIFIED/);
  }
});
test('control: section "none" — check not run and flagged', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post'); c.set('f_post_sec', 'none');
  assert.equal(c.compute().post, null);
  assert.match(c.text('warnBanner'), /no valid post section/);
});
test('control: Kz follows the published form at the entered elevation (B, C, D; 5 to 200 ft)', () => {
  for (const e of ['B', 'C', 'D']) for (const z of [5, 15, 30, 60, 100, 200]) {
    const c = h.load(TOOL);
    c.setMany({ f_exp: e, f_z: z });
    near(c.compute().wind.kz, h.kz(z, e), 1e-9, `Kz(${z} ft, Exp ${e})`);
  }
});
test('control: glass support statics on the default page — wind F = q H B/2, M = F H/2; 200 lb M = P h', () => {
  const c = h.load(TOOL);
  const d = c.form(), R = c.compute();
  const F = R.wind.qwind * (d.glassH / 12) * (d.panelW / d.supports / 12);
  const wind = R.support.cases.find((k) => k.kind === 'wind');
  near(wind.F, F, 1e-12, 'wind force on the checked support (lb)'); near(wind.M, F * d.glassH / 2, 1e-12, 'wind moment (in-lb)');
  near(R.support.cases.find((k) => /200 lb/.test(k.name)).M, d.P200 * d.loadH, 1e-12, '200 lb moment (in-lb)');
});

// ---------------------------------------------------------------------------------------------
// 5. Flags and traceability
// ---------------------------------------------------------------------------------------------
test('regression: the reduced ("triangular") post wind option is flagged', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post'); c.set('f_windk', 3);
  assert.match(c.text('results'), /Reduced post wind moment/i);
});
test('regression: the entered substrate note and glazing note reach the results', () => {
  const c = h.load(TOOL);
  c.setMany({ f_substrate: 'SYNTHETIC SUBSTRATE NOTE 123', f_glassNote: 'SYNTHETIC GLAZING NOTE 456' });
  assert.match(c.text('results'), /SYNTHETIC SUBSTRATE NOTE 123/);
  assert.match(c.text('results'), /SYNTHETIC GLAZING NOTE 456/);
});
test('regression: guard post deflection uses the larger of 200 lb and 50 plf x post spacing', () => {
  for (const L of [36, 96]) {
    const c = h.load(TOOL);
    c.set('f_type', 'post'); c.set('f_postL', L);
    const d = c.form(), R = c.compute(), EI = d.E * 1000 * R.post.sec.I;
    const P = Math.max(200, 50 * L / 12);
    near(R.post.defl, R.post.V_wind * d.postH ** 3 / (8 * EI) + P * d.postH ** 3 / (3 * EI), 1e-9, `L = ${L} in: post deflection (in)`);
  }
});
test('regression: a blank stand-off projection gives no verdict', () => { const c = h.load(TOOL); c.set('f_so_e', ''); mustBeBlocked(c, 'stand-off projection blank'); });

// ---------------------------------------------------------------------------------------------
// 6. Mounting plate: bends under the whole tension row, not one anchor of it.
//    Free body: row tension = M / a; plate moment = row tension x arm; t = sqrt(6 M / (Fb b)).
// ---------------------------------------------------------------------------------------------
const handPlate = (M, d) => Math.sqrt(6 * (M / d.a_sp) * d.plate_arm / (0.66 * d.plate_Fy * 1000 * d.plate_b));
test('regression: plate thickness from the whole tension row — hand value 0.4517 in on the default page', () => {
  const c = h.load(TOOL), p = c.compute().support.govPlate.plate;
  near(p.Trow, 200 * 42 / 4, 1e-12, 'row tension = 8,400 / 4 = 2,100 lb');
  near(p.M, 3150, 1e-12, 'plate moment = 2,100 x 1.5 (in-lb)');
  near(p.tReq, Math.sqrt(6 * 3150 / (0.66 * 35000 * 4)), 1e-12, 'required thickness (in)');
  assert.match(plateLine(c).line, /whole tension row over the entered plate width/);
});
test('regression: splitting the same row between more anchors does not thin the plate (1 to 4 in tension)', () => {
  for (const nt of [1, 2, 3, 4]) {
    const c = h.load(TOOL);
    c.setMany({ f_a_n: 2 * nt, f_a_nt: nt });
    near(c.compute().support.govPlate.plate.tReq, handPlate(8400, c.form()), 1e-9, `nt = ${nt}: required thickness (in)`);
  }
});
test('regression: plate check against hand values over widths, arms, lever arms, strengths and all presets', () => {
  for (const type of ['', 'presidential']) for (const b of [4, 6, 8, 12]) for (const arm of [1, 1.5, 3]) for (const sp of [3, 4, 8]) for (const Fy of [35, 50]) {
    const c = h.load(TOOL);
    if (type) c.set('f_type', type);
    c.setMany({ f_plate_b: b, f_plate_arm: arm, f_a_sp: sp, f_plate_Fy: Fy });
    const s = c.compute().support, want = handPlate(Math.max(...s.cases.map((k) => k.M)), c.form());
    near(s.govPlate.plate.tReq, want, 1e-9, `${type || 'default'} b=${b} arm=${arm} a=${sp} Fy=${Fy}`);
    assert.equal(plateLine(c).verdict, want <= 0.375 ? PASS : FAIL, plateLine(c).line);
  }
});
test('control: a 1/2 in plate, or a 6 in wide 3/8 in plate, clears the default loads', () => {
  for (const v of [{ f_plate_t: 0.5 }, { f_plate_b: 6 }]) {
    const c = h.load(TOOL);
    c.setMany(v);
    assert.equal(plateLine(c).verdict, PASS, plateLine(c).line);
    assert.doesNotMatch(c.text('warnBanner'), /Mounting plate/);
  }
});
test('regression: the plate uses the largest overturning case even when shear governs the anchors', () => {
  const c = h.load(TOOL);
  // Wind has the larger force, the 200 lb load the larger moment; a weak shear capacity makes wind govern the anchors.
  c.setMany({ f_V: 185, f_anchorSource: 'SYNTHETIC-TABLE-1', f_a_T: 100000, f_a_V: 500 });
  const d = c.form(), s = c.compute().support;
  assert.equal(s.govAnchor.kind, 'wind');
  assert.match(s.govPlate.name, /200 lb/);
  near(s.govPlate.plate.tReq, handPlate(200 * d.loadH, d), 1e-9, 'plate thickness from the 200 lb case (in)');
  assert.ok(s.govPlate.plate.tReq > s.govAnchor.plate.tReq);
  assert.match(plateLine(c).line, /0\.452 in/);
});
test('regression: post mode shows no plate check, so it raises no plate flag', () => {
  const c = h.load(TOOL);
  c.set('f_type', 'post'); c.set('f_plate_t', 0.1);
  assert.equal(plateLine(c), undefined);
  assert.doesNotMatch(c.text('warnBanner') + c.text('results'), /Mounting plate (is too thin|thickness)/);
});
