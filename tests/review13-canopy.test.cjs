// Review 13 regression tests - Canopy Calculator (canopy-wind-calc/index.html)
//
//   npm install --no-save jsdom
//   node --test tests/review13-canopy.test.cjs
//   R13_CANOPY_HTML=/path/to/another/index.html node --test tests/review13-canopy.test.cjs
//
// Every test drives the real page through its form fields and reads the printed report lines.
// Expected values are hand formulas written out here - no calculator function produces an expectation.
//   CONTROL    - passes on the reviewed commit 2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and on the fix.
//   REGRESSION - fails on that commit, passes with the Review 13 fix.
// The coefficients GCp (+0.65 / -0.85) and the solidity factor are the page's own defaults [TOOL-CN];
// they were NOT verified against the ASCE 7 figure in this review.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { open, near } = require("./r13-dom.cjs");

const HTML = process.env.R13_CANOPY_HTML || path.join(__dirname, "..", "canopy-wind-calc", "index.html");

// Synthetic attached canopy: 16 ft long x 12 ft projection (144 in), 2 arms at 60 deg from vertical,
// 14 ft HSS 2x2x1/8 arm (A 0.94 in^2, I 0.55 in^4), 4 bolts per wall bracket, canopy at 10 ft.
// Building height h = 15 ft in the base case so that q is the same on the reviewed commit and the fix.
const BASE = { f_support_type: "arm", f_total_len: 16, f_nSec: 4, f_depth_in: 144, f_n_arms: 2, f_bolts_bracket: 4,
  f_V: 115, f_exp: "C", f_h: 15, f_he: 15, f_hc: 10, f_dl: 5,
  f_v_trib: 4, f_v_len: 12, f_v_span: 1, f_h_trib: 6, f_h_len: 16, f_h_span: 1, f_s_len: 14, f_s_angle: 60 };

// ---- hand values ------------------------------------------------------------------------------
const kz = z => 2.41 * Math.pow(Math.max(z, 15) / 2460, 2 / 9.8);           // Exposure C, 15 ft floor
const qz = z => 0.00256 * kz(z) * 115 * 115;                                 // psf (Kd applied in the pressure)
const press = (z, eps) => ({ dn: qz(z) * 0.85 * 0.65 * eps, up: qz(z) * 0.85 * -0.85 * eps });   // psf [TOOL-CN]
const TRIB = 16 / 2 * 12;                                                    // sf per arm
const COS = Math.cos(60 * Math.PI / 180), SIN = Math.sin(60 * Math.PI / 180);
const ARM_A = 0.94, ARM_R = Math.sqrt(0.55 / 0.94);
const FCA = Math.PI * Math.PI * 10100 / Math.pow(14 * 12 / ARM_R, 2) / 1.65; // ksi, Euler range (KL/r = 220 > Cc)

async function page(over) {
  const c = await open(HTML);
  c.setAll(Object.assign({}, BASE, over || {}));
  const d = c.window.readForm(), R = c.window.computeAll(d);
  const lines = c.checks("report");
  return { c, d, R, lines, all: re => lines.filter(x => re.test(x.text)) };
}

// ================================= CONTROLS =================================

test("CONTROL wind and ASD combinations with dead load credit (h = 15 ft)", async () => {
  const x = await page();
  const p = press(15, 0.65);
  near(x.R.wind.kz, 0.8512, 5e-4, "Kz"); near(x.R.wind.qz, qz(15), 0.01, "qz");
  near(x.R.wind.pUp, p.dn, 0.01, "downward pressure"); near(x.R.wind.pLo, p.up, 0.01, "uplift pressure");
  assert.ok(x.R.wind.pLo < 0 && x.R.wind.pUp > 0, "uplift negative, downward positive");
  near(x.R.strut.q_down, 5 + 0.6 * p.dn, 1e-3, "D + 0.6W down"); near(x.R.strut.q_up, 0.6 * Math.abs(p.up) - 0.6 * 5, 1e-3, "0.6W up - 0.6D");
  near(x.R.vert.qMinus, 0.6 * 5 * 4 + 0.6 * p.up * 4, 0.01, "frame 0.6D + 0.6W (uplift, plf)");
  x.c.close();
});

test("CONTROL arm statics and direct-bolt cantilever anchors", async () => {
  let x = await page();
  const qd = 5 + 0.6 * press(15, 0.65).dn;
  near(x.R.strut.axial * 1000, qd * TRIB / COS, 1.0, "arm axial = Rv / cos(angle)");
  near(x.R.c3.Vdem, qd * TRIB / COS * COS / 4, 0.5, "anchor shear per bracket anchor"); near(x.R.c3.Tdem, qd * TRIB / COS * SIN / 4, 0.5, "anchor tension per bracket anchor");
  x.c.close();
  x = await page({ f_support_type: "cantilever" });           // V = q*P*s ; T = q*P^2/2*s / jd, s = 2 ft, jd = 6 in
  near(x.R.c3.Vdem, qd * 12 * 2, 0.5, "cantilever shear / anchor"); near(x.R.c3.Tdem, qd * 12 * 12 / 2 * 2 * 12 / 6, 1.0, "cantilever tension / anchor");
  x.c.close();
});

test("CONTROL no net uplift (dead 30 psf): no compression check and no fastener tension", async () => {
  const x = await page({ f_dl: 30 });
  assert.ok(x.R.strut.q_up < 0);
  assert.equal(x.all(/\(compression/).length, 0);
  for (const l of x.all(/^Tension \/ 1 bolt/)) assert.match(l.text, /—/);
  x.c.close();
});

test("CONTROL a zero anchor allowable reads [CHECK]", async () => {
  const x = await page({ f_c3_T: 0 });
  assert.equal(x.all(/^Tension \/ 1 anchor/)[0].verdict, "[CHECK]");
  x.c.close();
});

// ================================ REGRESSIONS ================================

test("REGRESSION R13-C1 arm buckling is checked whenever there is net uplift, not only when uplift exceeds gravity", async () => {
  // solid roof, dead 2 psf: gravity 'governs' by 0.26 psf, but the arm still goes into compression under uplift
  const p = press(15, 1.0), qDown = 2 + 0.6 * p.dn, qUp = 0.6 * Math.abs(p.up) - 0.6 * 2;
  assert.ok(qDown > qUp && qUp > 0, "gravity case is larger; uplift still exists");
  const fc = qUp * TRIB / COS / 1000 / ARM_A;                 // ksi
  near(fc, 2.306, 5e-3, "hand fc"); near(FCA, 1.2526, 2e-3, "hand Fca");
  assert.ok(fc / FCA > 1.8, "arm is 84% over its buckling allowable");
  let x = await page({ f_roof: "solid", f_dl: 2 });
  let comp = x.all(/\(compression/);
  assert.equal(comp.length, 1, "a compression / buckling line is printed"); assert.equal(comp[0].verdict, "[CHECK]");
  assert.equal(x.all(/\(tension/).length, 1, "the tension line is still printed");
  near(x.R.strut.FcC, fc, 5e-3, "fc"); near(x.R.strut.Fca, FCA, 2e-3, "Fca");
  x.c.close();
  // control: dead 1.5 psf, uplift exceeds gravity - both versions report the buckling failure here
  x = await page({ f_roof: "solid", f_dl: 1.5 });
  comp = x.all(/\(compression/);
  assert.equal(comp.length, 1); assert.equal(comp[0].verdict, "[CHECK]");
  x.c.close();
});

test("REGRESSION R13-C2 fastener uplift tension is reported whenever there is net uplift", async () => {
  // same case: vertical frame 4 ft tributary, 12 ft simple span -> end reaction under 0.6D + 0.6W(up)
  const p = press(15, 1.0);
  const vUp = Math.abs(0.6 * 2 * 4 + 0.6 * p.up * 4) * 12 / 2;   // lb
  near(vUp, 271.0, 0.3, "hand uplift reaction");
  const x = await page({ f_roof: "solid", f_dl: 2 });
  near(x.R.c2.Tdem, vUp, 0.5, "secondary fastener tension"); assert.ok(x.R.c1.Tdem > 0, "bracket bolt pull-out reported");
  const t = x.all(/^Tension \/ 1 bolt/);
  assert.equal(t.length, 2);
  assert.match(t[1].text, /271\.0 lbs/); assert.equal(t[1].verdict, "[CHECK]", "271 lb against a 250 lb allowable");
  x.c.close();
});

test("REGRESSION R13-C3 velocity pressure is taken at the building mean roof height, not the canopy height", async () => {
  let x = await page({ f_h: 30, f_he: 30 });
  near(x.R.wind.kz, kz(30), 5e-4, "Kz at h = 30 ft"); near(x.R.wind.kz, 0.9805, 5e-4, "Kz at h = 30 ft"); near(x.R.wind.qz, qz(30), 0.01, "q at h = 30 ft");
  assert.match(x.c.text("report"), /30\.0\s*0\.98\s*33\.20/, "printed z / Kz / q row");
  x.c.close();
  x = await page({ f_h: 60, f_he: 60 });
  near(x.R.wind.qz / qz(15), 1.327, 2e-3, "q(h = 60 ft) / q(15 ft)");
  x.c.close();
  x = await page({ f_h: 8, f_he: 8, f_hc: 25 });               // h is not taken below the canopy height
  near(x.R.wind.kz, kz(25), 5e-4, "Kz with canopy above the entered roof height");
  x.c.close();
});

test("REGRESSION R13-C4 one arm's force is shared only by the anchors of one wall bracket", async () => {
  const N = (5 + 0.6 * press(15, 0.65).dn) * TRIB / COS;       // lb in one arm
  let x = await page({ f_bolts_bracket: 2 });                   // 2 bolts per bracket (n anchors field left at 4)
  near(x.R.c3.Vdem, N * COS / 2, 0.5, "shear / anchor with 2 bolts per bracket"); near(x.R.c3.Tdem, N * SIN / 2, 0.5, "tension / anchor with 2 bolts per bracket");
  x.c.close();
  x = await page({ f_c3_n: 8 });                                // help text: "total number of back anchors" = 2 arms x 4
  near(x.R.c3.Vdem, N * COS / 4, 0.5, "shear / anchor"); near(x.R.c3.Tdem, N * SIN / 4, 0.5, "tension / anchor");
  assert.equal(x.all(/^Tension \/ 1 anchor/)[0].verdict, "[CHECK]", "466 lb against 445 lb");
  x.c.close();
});

test("REGRESSION R13-C5 a blank bolt safety factor is not an infinite allowable", async () => {
  const x = await page({ f_c1_omega: "" });
  const l = x.all(/^Shear \/ 1 bolt/)[0];
  assert.equal(l.verdict, "[CHECK]"); assert.doesNotMatch(l.text, /Infinity/);
  x.c.close();
});
