// Review 13 regression tests - Aluminum Pergola Wind & Structure Check (pergola-wind-calc/index.html)
//
//   npm install --no-save jsdom
//   node --test tests/review13-pergola.test.cjs
//   R13_PERGOLA_HTML=/path/to/another/index.html node --test tests/review13-pergola.test.cjs
//
// Every test drives the real page through its form fields and reads the printed report lines.
// Expected values are hand formulas written out here - no calculator function produces an expectation.
//   CONTROL    - passes on the reviewed commit 2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and on the fix.
//   REGRESSION - fails on that commit, passes with the Review 13 fix.
// The roof coefficients C_N (+1.2 / -1.1) are the page's own presets [TOOL-CN]; they were NOT
// verified against the ASCE 7 figures in this review.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { open, near, norm } = require("./r13-dom.cjs");

const HTML = process.env.R13_PERGOLA_HTML || path.join(__dirname, "..", "pergola-wind-calc", "index.html");

// Synthetic flat 12 ft x 16 ft freestanding pergola on 4 posts; everything else is the shipped default
// (Kd 0.85 inside q, G 0.85, solidity 0.25, Cf 1.6, dead 3.5 psf, 6x6x1/4 post, K 2.1, base-plate
//  gage 5.5 in, 4 anchors at T 445 / V 595 lb, footing 2.5 x 2.5 x 2.5 ft at 150 pcf, mu 0.40).
const BASE = { f_sys: "free", f_len: 16, f_wid: 12, f_nPostL: 2, f_nPostW: 2, f_bayL: 15, f_bayW: 11, f_htClear: 9.5, f_htOverall: 10,
  f_V: 115, f_exp: "C", f_r_span: 11, f_r_spans: 1, f_b_span: 15, f_b_trib: 6, f_b_spans: 1, f_p_ht: 9.5 };

// ---- hand values for the baseline -------------------------------------------------------------
const KZ = 2.41 * Math.pow(15 / 2460, 2 / 9.8);              // h = 10 ft -> 15 ft floor, Exposure C
const QZ = 0.00256 * KZ * 0.85 * 115 * 115;                  // psf (Kd inside q in this page)
const P_UP = QZ * 0.85 * -1.1, P_DN = QZ * 0.85 * 1.2;       // psf [TOOL-CN]
const F_LAT = QZ * 0.85 * 1.6 * (0.25 * 16 * 10);            // lb, Cf x solidity x L x h
const V_POST = F_LAT / 4;                                    // lb per post
const TRIB = 16 * 12 / 4;                                    // sf per post
const P_D = 3.5 * TRIB, P_WUP = Math.abs(P_UP) * TRIB;       // lb
const T_UP = (0.6 * P_WUP - 0.6 * P_D) / 4;                  // lb per anchor, net direct uplift (0.6W - 0.6D)
const T_COUPLE = 0.6 * (V_POST * 9.5 * 12) / (5.5 * 2);      // lb per tension anchor, base-moment couple 0.6*V*H/(s*n_t)

async function page(over) {
  const c = await open(HTML);
  c.setAll(Object.assign({}, BASE, over || {}));
  const d = c.window.readForm(), R = c.window.computeAll(d);
  const lines = c.checks("report");
  return { c, d, R, lines, line: re => { const l = lines.find(x => re.test(x.text)); if (!l) throw new Error("no report line " + re); return l; } };
}
const fsOf = l => parseFloat(/FS = ([\d.]+)/.exec(l.text)[1]);

// ================================= CONTROLS =================================

test("CONTROL wind: Kz, qz, net roof pressures and lateral frame force", async () => {
  const x = await page();
  near(x.R.wind.kz, KZ, 5e-4, "Kz"); near(x.R.wind.kz, 0.8512, 5e-4, "Kz"); near(x.R.wind.qz, QZ, 0.01, "qz");
  near(x.R.wind.pUp, P_UP, 0.01, "p uplift"); near(x.R.wind.pDn, P_DN, 0.01, "p down");
  assert.ok(x.R.wind.pUp < 0 && x.R.wind.pDn > 0, "uplift negative, downward positive");
  near(x.R.wind.Flat, F_LAT, 0.5, "lateral force");
  x.c.close();
});

test("CONTROL ASD combinations and dead load credit: D + 0.6W(down) and 0.6W(up) - 0.6D", async () => {
  let x = await page();
  const trib = 3.625 / 12, dl = 3.5 * trib;
  near(x.R.rafter.qPlus, dl + 0.6 * P_DN * trib, 0.01, "rafter q+"); near(x.R.rafter.qMinus, 0.6 * Math.abs(P_UP) * trib - 0.6 * dl, 0.01, "rafter q-");
  near(x.R.post.N_tens * 1000, 0.6 * P_WUP - 0.6 * P_D, 0.5, "post net uplift");
  x.c.close();
  x = await page({ f_dl: 10 });                              // more dead load -> less net uplift, by 0.6 x (10 - 3.5) x 48 lb
  near(x.R.post.N_tens * 1000, 0.6 * P_WUP - 0.6 * 10 * TRIB, 0.5, "post net uplift at 10 psf dead");
  x.c.close();
});

test("CONTROL span count: 3 or more spans use wL^2/10 for the beam", async () => {
  const one = await page(), three = await page({ f_b_spans: 3 });
  near(three.R.beam.Mgov / one.R.beam.Mgov, 0.8, 1e-6, "M(3 spans)/M(simple)");
  one.c.close(); three.c.close();
});

test("CONTROL a zero anchor allowable reads [CHECK]; direct-uplift footing check is unchanged", async () => {
  let x = await page({ f_c3_T: 0 });
  assert.equal(x.line(/^Tension \/ anchor/).verdict, "[CHECK]"); x.c.close();
  x = await page({ f_c2_T: 0 });
  assert.equal(x.line(/^Uplift withdrawal \/ screw/).verdict, "[CHECK]"); x.c.close();
  x = await page({ f_ft_W: 3, f_ft_L: 3, f_ft_D: 2.5 });
  near(fsOf(x.line(/^Direct uplift/)), (3 * 3 * 2.5 * 150 + P_D) / (P_WUP - P_D), 0.01, "direct uplift FS");
  x.c.close();
});

test("CONTROL with no lateral force there is no base moment, so anchors carry direct uplift only", async () => {
  const x = await page({ f_Cf: 0 });
  near(x.R.c3.Tdem, T_UP, 0.5, "anchor tension without lateral force");
  x.c.close();
});

// ================================ REGRESSIONS ================================

test("REGRESSION R13-P1 base anchors of the cantilever post carry the base-moment couple as well as direct uplift", async () => {
  let x = await page();
  near(T_UP, 139.7, 0.2, "hand T_up"); near(T_COUPLE, 2071.4, 0.5, "hand T_couple");
  near(x.R.c3.Tdem, T_UP + T_COUPLE, 1.0, "anchor tension (lb)");
  const t = x.line(/^Tension \/ anchor/);
  assert.equal(t.verdict, "[CHECK]", "2211 lb demand against a 445 lb allowable must not read Satisfactory");
  assert.match(t.text, /2211 lb/);
  assert.equal(x.line(/^Anchor interaction/).verdict, "[CHECK]");
  near(x.R.c3.inter, (T_UP + T_COUPLE) / 445 + (0.6 * V_POST / 4) / 595, 5e-3, "interaction");
  x.c.close();
  // attached option: the page's own base moment is V*H/2, so the couple halves
  x = await page({ f_sys: "attached" });
  near(x.R.c3.Tdem, T_UP + T_COUPLE / 2, 1.0, "anchor tension, attached (lb)");
  x.c.close();
});

test("REGRESSION R13-P2 footing overturning and sliding use dead weight less the concurrent wind uplift", async () => {
  // footing 3.0 x 3.0 x 2.5 ft: W = 3375 + 168 = 3543 lb; concurrent uplift on the post = 1099 lb
  const W = 3 * 3 * 2.5 * 150 + P_D, N = W - P_WUP;
  const fsOT = N * 1.5 / (V_POST * (9.5 + 2.5));             // resisting arm B/2 = 1.5 ft; overturning arm to footing base
  const fsSl = 0.40 * N / V_POST;
  near(fsOT, 0.917, 2e-3, "hand FS overturning"); near(fsSl, 2.934, 2e-3, "hand FS sliding");
  const x = await page({ f_ft_W: 3, f_ft_L: 3, f_ft_D: 2.5 });
  const ot = x.line(/^Overturning nominal FS/), sl = x.line(/^Sliding nominal FS/);
  near(fsOf(ot), fsOT, 0.006, "printed overturning FS"); assert.equal(ot.verdict, "[CHECK]", "FS 0.92 is below the 1.5 target");
  near(fsOf(sl), fsSl, 0.006, "printed sliding FS");
  near(x.R.footing.FS_OT, fsOT, 2e-3, "FS_OT"); near(x.R.footing.FS_sl, fsSl, 2e-3, "FS_sl");
  x.c.close();
});

test("REGRESSION R13-P3 printed wind note describes what was computed when 'force method' is selected", async () => {
  const cn = await page({ f_method: "cn" }), force = await page({ f_method: "force" });
  near(force.R.wind.pUp, cn.R.wind.pUp, 1e-9, "selector does not change roof pressure"); near(force.R.rafter.Fb, cn.R.rafter.Fb, 1e-9, "nor the rafter stress");
  const note = norm([...force.c.el("report").querySelectorAll("p.note")].map(n => n.textContent).find(t => /open structure/.test(t)));
  assert.match(note, /Roof members: net pressure coefficients/);
  assert.match(note, /does not change this calculation/);
  cn.c.close(); force.c.close();
});

test("REGRESSION R13-P4 report carries no empty 'Prepared by , License #' line", async () => {
  const x = await page();
  assert.doesNotMatch(x.c.text("report"), /Prepared by\s*,/);
  x.c.close();
});

test("REGRESSION R13-P5 a blank or zero bolt safety factor is not an infinite allowable", async () => {
  for (const om of ["", 0]) {
    const x = await page({ f_c1_omega: om });
    const l = x.line(/^Shear \/ bolt/);
    assert.equal(l.verdict, "[CHECK]", `omega "${om}"`); assert.doesNotMatch(l.text, /Infinity/);
    x.c.close();
  }
  const x = await page();                                    // control: shipped factor 2.0 -> 0.45*70000*Ab/2
  near(x.R.c1.Vallow, 0.45 * 70000 * Math.PI / 4 * 0.375 * 0.375 / 2, 0.5, "bolt allowable");
  assert.equal(x.line(/^Shear \/ bolt/).verdict, "[Satisfactory]");
  x.c.close();
});
