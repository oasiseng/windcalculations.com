"use strict";
/*
 * Regression tests for rtu-calculator.html (RTU / Rooftop Equipment Wind Force Calculator)
 * Oasis Engineering Review 14.
 *
 * Run from the repository root (Node >= 18, no dependencies, no network):
 *     node --test tests/review14-rtu.test.cjs
 * Test another copy of the page (for example the pre-fix revision) without moving files:
 *     REVIEW14_RTU_HTML=/path/to/rtu-calculator.html node --test tests/review14-rtu.test.cjs
 *
 * Every fixture is synthetic. Expected values are computed in this file from the closed forms
 * the page states it implements; they do not call page code. The exposure constants, the
 * Sec. 29.4.1 coefficients and Kd used below are the ones the page states. Confirming them
 * against the licensed standard, its supplements and errata is a PE REVIEW item.
 *
 *   control  = passes on windcalculations.com@2d74e975922ef3dbfed9ff4f1620af5731f2dfe7 and after the fix
 *   R14-n    = regression test for Review 14 finding n: fails on that commit, passes after the fix
 *   guard    = passes on both; stops the fix from over-correcting
 * rtu-calculator.html is byte-identical at 397de63 (main on 2026-12-19), so the same results hold there.
 */
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage } = require("./page-harness.cjs");

const HTML = process.env.REVIEW14_RTU_HTML || path.join(__dirname, "..", "rtu-calculator.html");

/* ---------- independent closed forms (stated basis of the page) ---------- */
const T = {
  "7-22": { mult: 2.41, B: [7.5, 3280], C: [9.8, 2460], D: [11.5, 1935] },
  "7-16": { mult: 2.01, B: [7.0, 1200], C: [9.5, 900], D: [11.5, 700] },
};
const kz = (z, exp, ed) => T[ed].mult * Math.pow(Math.min(Math.max(z, 15), T[ed][exp][1]) / T[ed][exp][1], 2 / T[ed][exp][0]);
const COMBO = { asd_06: [0.6, 0.6], asd_10: [1.0, 0.6], str_09: [0.9, 1.0] }; // [fD, fW]
const DEF = { edition: "7-22", V: 140, exposure: "C", h: 30, elevation: 0, kzt: 1, kd: 0.85, gcrLateral: 1.9, gcrUplift: 1.5,
  areaLateral: 48, areaPlan: 48, weight: 3500, unitHeight: 6, curbHeight: 0.5, baseDim: 6, anchorCount: 4, friction: 0.3, combo: "asd_06" };

/** Forces and rigid-body statics. `fD` may be overridden to model the governing minimum-dead-load combination. */
function expected(over, fDOverride) {
  const i = { ...DEF, ...over };
  const Kh = kz(i.h, i.exposure, i.edition);
  const Ke = Math.exp(-0.0000362 * Math.max(i.elevation, 0));
  const qNoKd = 0.00256 * Kh * i.kzt * Ke * i.V * i.V;
  const Fh = qNoKd * i.kd * i.gcrLateral * i.areaLateral; // Kd once, whichever edition form displays it
  const Fv = qNoKd * i.kd * i.gcrUplift * i.areaPlan;
  const [fD0, fW] = COMBO[i.combo];
  const fD = fDOverride === undefined ? fD0 : fDOverride;
  const lat = fW * Fh, up = fW * Fv, dead = fD * i.weight;
  const net = dead - up; // + download / - uplift
  const arm = i.curbHeight + i.unitHeight / 2;
  const Mot = lat * arm;
  const Mres = Math.max(net, 0) * i.baseDim / 2;
  const Mnet = Math.max(Mot - net * i.baseDim / 2, 0);
  // two anchor rows s apart, n/2 per row, pivot on the leeward row
  const tension = (s) => Math.max(Mot / s - net / 2, 0) / (i.anchorCount / 2);
  return { i, Kh, Ke, qNoKd, qh: i.edition === "7-16" ? qNoKd * i.kd : qNoKd, Fh, Fv, lat, up, dead, net, arm, Mot, Mres, Mnet, tension,
    slideRes: i.friction * Math.max(net, 0) };
}

const close = (actual, wanted, rel, msg) =>
  assert.ok(Math.abs(actual - wanted) <= rel * Math.max(1, Math.abs(wanted)), `${msg}: got ${actual}, expected ${wanted}`);

/* ---------- page driver ---------- */
const ID = { edition: "edition", riskCategory: "risk-category", V: "basic-speed", exposure: "exposure", h: "mean-roof-height",
  elevation: "elevation", kzt: "kzt", kd: "kd", gcrLateral: "gcr-lateral", gcrUplift: "gcr-uplift", areaLateral: "area-lateral",
  areaPlan: "area-plan", weight: "weight", unitHeight: "unit-height", curbHeight: "curb-height", baseDim: "base-dim",
  anchorCount: "anchor-count", friction: "friction", combo: "combo",
  buildingB: "building-b", buildingL: "building-l", anchorSpacing: "anchor-spacing" };

function calc(inputs) {
  const page = loadPage(HTML, { expose: ["computeResults", "collectInputs"] });
  for (const [k, v] of Object.entries(inputs || {})) page.el(ID[k] || k).value = String(v);
  page.fire("rtu-form", "submit"); // same path as the Calculate button
  return page;
}
const resultShown = (page) => page.visible("result-content");
const results = (page) => page.api.computeResults(page.api.collectInputs());
const stabilityText = (page) => page.text("stability-table-body");
const sliding = (page) => /Sliding check\s+(OK without anchorage|Anchorage required)/.exec(stabilityText(page))[1];
const overturning = (page) => /Overturning check\s+(OK without anchorage|Anchorage required)/.exec(stabilityText(page))[1];
const exportedSummary = (page) => {
  page.fire("export-record", "click");
  assert.equal(page.record.blobs.length, 1, "export produced no document");
  return page.stripTags(/<h2>Summary<\/h2><table><tbody>([\s\S]*?)<\/tbody><\/table>/.exec(page.record.blobs[0])[1]);
};

/* =====================================================================================
 * CONTROLS
 * ===================================================================================== */
test("control: reference case equals the closed form - ASCE 7-22, Kd once, in the force equation", () => {
  const page = calc({});
  const r = results(page), e = expected({});
  close(r.Kh, e.Kh, 1e-13, "Kh");
  close(r.qh, e.qh, 1e-13, "qh (psf)");
  close(r.qh, 49.1970, 1e-5, "qh hand value (psf)");
  close(r.Fh, e.Fh, 1e-13, "Fh (lb)");
  close(r.Fv, e.Fv, 1e-13, "Fv (lb)");
  close(r.designLateral, e.lat, 1e-13, "0.6 Fh (lb)");
  close(r.designUplift, e.up, 1e-13, "0.6 Fv (lb)");
  close(r.netDownload, e.net, 1e-12, "net download (lb)");
  close(r.mOverturn, e.Mot, 1e-13, "M_ot (lb-ft)");
  close(r.mResist, e.Mres, 1e-12, "M_res (lb-ft)");
  close(r.slideResist, e.slideRes, 1e-12, "sliding resistance (lb)");
  assert.equal(page.text("qh-value"), "49.20 psf");
  assert.equal(page.text("fh-value"), "3814 lb");
  assert.equal(page.text("design-lateral-value"), "2288 lb");
  assert.equal(page.text("design-uplift-value"), "1807 lb");
  assert.equal(overturning(page), "Anchorage required");
  assert.equal(sliding(page), "Anchorage required");
});

test("control: gust and force coefficients enter once through GCr on raw projected areas", () => {
  const r = results(calc({}));
  close(r.Fh / (r.qh * 0.85 * 48), 1.9, 1e-13, "Fh / (qh Kd Af)");
  close(r.Fv / (r.qh * 0.85 * 48), 1.5, 1e-13, "Fv / (qh Kd Ar)");
});

test("control: ASCE 7-16 form places Kd inside qh and nowhere else; both editions apply Kd exactly once", () => {
  const r22 = results(calc({})), r16 = results(calc({ edition: "7-16" }));
  const e16 = expected({ edition: "7-16" });
  close(r16.qh, e16.qh, 1e-13, "qh 7-16 (psf, Kd included)");
  close(r16.Fh, e16.Fh, 1e-13, "Fh 7-16 (lb)");
  assert.equal(r22.qzKdFactor * r22.forceKdFactor, 0.85);
  assert.equal(r16.qzKdFactor * r16.forceKdFactor, 0.85);
  close(r16.Fh / r22.Fh, kz(30, "C", "7-16") / kz(30, "C", "7-22"), 1e-13, "edition force ratio = Kh ratio only");
});

test("control: two rooftop units, same plan area, different heights", () => {
  // face width 8 ft, base 6 ft parallel to wind, curb 1 ft: unit A is 3 ft tall, unit B is 6 ft tall
  const A = { areaPlan: 48, baseDim: 6, curbHeight: 1, unitHeight: 3, areaLateral: 8 * (3 + 1) };
  const B = { areaPlan: 48, baseDim: 6, curbHeight: 1, unitHeight: 6, areaLateral: 8 * (6 + 1) };
  const a = results(calc(A)), b = results(calc(B));
  assert.equal(a.Fv, b.Fv, "uplift depends on plan area only");
  close(b.Fh / a.Fh, 56 / 32, 1e-13, "lateral force ratio = face area ratio");
  close(b.mOverturn / a.mOverturn, (56 * 4.0) / (32 * 2.5), 1e-13, "overturning ratio = (Af x arm) ratio");
  close(b.mOverturn, expected(B).Mot, 1e-13, "M_ot unit B (lb-ft)");
});

test("control: speed scaling is quadratic for pressure and forces, not for dead-load-offset quantities", () => {
  const a = results(calc({ V: 100 })), b = results(calc({ V: 200 }));
  for (const k of ["qh", "Fh", "Fv", "designLateral", "designUplift", "mOverturn"]) close(b[k] / a[k], 4, 1e-13, `${k}(200)/${k}(100)`);
  assert.ok(a.netUplift === 0 && b.netUplift > 0, "net uplift is offset by dead load and clamped at zero");
  assert.ok(a.mResist > 0 && b.mResist === 0, "resisting moment vanishes once uplift exceeds dead load");
});

test("control: Kz floor, exposure constants by edition, ground elevation factor", () => {
  close(results(calc({ h: 10 })).Kh, kz(15, "C", "7-22"), 1e-13, "Kh below 15 ft uses 15 ft");
  for (const ed of ["7-22", "7-16"]) for (const exp of ["B", "C", "D"]) {
    close(results(calc({ edition: ed, exposure: exp, h: 45 })).Kh, kz(45, exp, ed), 1e-13, `Kh(45 ft, ${exp}, ${ed})`);
  }
  close(kz(33, "C", "7-22"), 1.0, 1e-3, "Kz(33 ft, C) 7-22 - reference condition of the basic wind speed");
  close(kz(33, "C", "7-16"), 1.0, 3e-3, "Kz(33 ft, C) 7-16");
  close(results(calc({ elevation: 5000 })).Ke, Math.exp(-0.181), 1e-13, "Ke at 5000 ft");
});

test("control: a missing input gives no result and names the field", () => {
  const page = calc({ weight: "" });
  assert.equal(resultShown(page), false);
  assert.match(page.text("error-summary"), /Operating weight/);
});

test("control: the exported record repeats the on-screen summary", () => {
  const page = calc({});
  const summary = exportedSummary(page);
  for (const id of ["qh-value", "fh-value", "design-lateral-value", "design-uplift-value", "net-uplift-value", "per-anchor-value"]) {
    assert.ok(summary.includes(page.text(id)), `export is missing the on-screen value "${page.text(id)}"`);
  }
  assert.match(page.el("record-text").value, /Code basis: ASCE 7-22 Sec\. 29\.4\.1/);
});

/* =====================================================================================
 * R14-2  Anchor tension must include overturning or say that it is not resolved
 * ===================================================================================== */
test("R14-2: the reference case never reports 0 lb anchor tension while overturning needs anchorage", () => {
  const page = calc({});
  const e = expected({});
  assert.equal(overturning(page), "Anchorage required");
  close(e.Mnet, 7128.42, 1e-5, "net overturning to anchors, hand value (lb-ft)");
  assert.doesNotMatch(page.text("per-anchor-value"), /\/\s*0 lb$/,
    `per-anchor tension is shown as 0 lb although ${e.Mnet.toFixed(0)} lb-ft of overturning must go into the anchors`);
});

test("R14-2: with the anchor row spacing entered, tension equals rigid-body statics", () => {
  assert.ok(loadPage(HTML).has("anchor-spacing"), "the page has no anchor-layout input, so overturning tension cannot be resolved");
  // 4 anchors, rows 6 ft apart
  let page = calc({ anchorSpacing: 6 }), e = expected({});
  close(results(page).anchorTension, e.tension(6), 1e-12, "tension per anchor (lb)");
  close(e.tension(6), 594.035, 1e-5, "hand value (lb)");
  assert.equal(page.text("per-anchor-value"), "572 lb / 594 lb");
  close(results(page).mNetOverturn, e.Mnet, 1e-12, "net overturning (lb-ft)");
  // anchors inset to 4 ft: shorter couple arm, higher tension
  page = calc({ anchorSpacing: 4 });
  close(results(page).anchorTension, e.tension(4), 1e-12, "tension with s = 4 ft (lb)");
  assert.ok(e.tension(4) > e.tension(6));
  // light unit in net uplift: overturning adds to the direct tension, never replaces it
  page = calc({ weight: 1500, anchorSpacing: 6 });
  e = expected({ weight: 1500 });
  const r = results(page);
  close(r.anchorTension, e.tension(6), 1e-12, "tension, net-uplift case (lb)");
  close(r.anchorTension, 2 * e.Mot / (6 * 4) + r.perAnchorTension, 1e-12, "tension = overturning couple + direct uplift share");
  // strength combination
  close(results(calc({ combo: "str_09", anchorSpacing: 6 })).anchorTension, expected({ combo: "str_09" }).tension(6), 1e-12, "tension, 0.9D + 1.0W (lb)");
});

test("R14-2: tension stays unresolved, not zero, for an odd anchor count or a blank spacing", () => {
  assert.ok(loadPage(HTML).has("anchor-spacing"), "the page has no anchor-layout input");
  for (const inp of [{}, { anchorCount: 3, anchorSpacing: 6 }, { anchorCount: 1, anchorSpacing: 6 }]) {
    const page = calc(inp), r = results(page);
    assert.equal(r.anchorTensionStatus, "unresolved");
    assert.equal(r.anchorTension, null);
    assert.match(page.text("per-anchor-value"), /not resolved/);
  }
  assert.equal(resultShown(calc({ anchorSpacing: 7 })), false, "row spacing larger than the base dimension must be rejected");
});

test("R14-2 guard (also passes at 2d74e97): 0 lb tension is reported when there is no net overturning", () => {
  const page = calc({ weight: 30000 });
  assert.equal(overturning(page), "OK without anchorage");
  assert.equal(sliding(page), "OK without anchorage");
  assert.match(page.text("per-anchor-value"), /\b0 lb$/);
});

test("R14-2: tension does not drop to zero when the unit weight crosses the base-edge stability limit", () => {
  // default unit, anchor rows 3 ft apart on a 6 ft base: 7460 lb and 7461 lb sit on either side of M_net = 0
  const at = (w) => { const page = calc({ weight: w, anchorSpacing: 3 }); return { r: results(page), page }; };
  const below = at(7460), above = at(7461);
  assert.ok(below.r.mNetOverturn > 0 && above.r.mNetOverturn === 0, "the two weights must straddle M_net = 0");
  close(above.r.anchorTension, expected({ weight: 7461 }).tension(3), 1e-12, "tension just above the limit (lb)");
  assert.ok(above.r.anchorTension > 600 && below.r.anchorTension - above.r.anchorTension < 1, "tension must be continuous");
  assert.match(above.page.text("per-anchor-value"), /\/ 66\d lb$/);
  // far heavier: no tension by either pivot
  assert.equal(at(30000).r.anchorTension, 0);
  // the decision log does not call a resolved tension unresolved
  assert.doesNotMatch(calc({ anchorSpacing: 6 }).text("decision-log"), /must be resolved by the engineer of record/);
  assert.match(calc({}).text("decision-log"), /must be resolved by the engineer of record/);
});

test("R14-4: the minimum GCr quoted in the error is never at or below the rejected entry", () => {
  const page = calc({ areaLateral: 164, buildingB: 10, buildingL: 12, h: 30, gcrLateral: 1.45 });
  assert.equal(resultShown(page), false);
  const m = /Lateral GCr ([\d.]+) is below the Sec\. 29\.4\.1 minimum of ([\d.]+)/.exec(page.text("err-gcr-lateral"));
  assert.ok(m, page.text("err-gcr-lateral"));
  assert.ok(Number(m[2]) > Number(m[1]), m[0]);
});

test("R14-2: the export labels the per-anchor value for what it is and carries the overturning to anchors", () => {
  const summary = exportedSummary(calc({}));
  assert.doesNotMatch(summary, /Tension per anchor \(overturning screening\)\s+\d+ \/ \d+ lb/,
    'export shows the shear / direct-tension pair "572 / 0 lb" under the label "Tension per anchor (overturning screening)"');
  assert.match(summary, /Net overturning to anchorage\s+7128 lb-ft/);
});

/* =====================================================================================
 * R14-4  A GCr below the Sec. 29.4.1 value needs the building dimensions; Kd has a floor
 * ===================================================================================== */
test("R14-4: the field hints do not describe the Sec. 29.4.1 reduction backwards", () => {
  const html = loadPage(HTML).html;
  assert.doesNotMatch(html, /reduced toward 1\.0 as A<sub>f<\/sub> approaches 0\.1 B h/,
    "lateral hint says GCr may fall toward 1.0 as Af approaches 0.1 B h; at 0.1 B h the value is still 1.9");
  assert.doesNotMatch(html, /reduced toward 1\.0 as A<sub>r<\/sub> approaches 0\.1 B L/,
    "uplift hint says GCr may fall toward 1.0 as Ar approaches 0.1 B L; at 0.1 B L the value is still 1.5");
});

test("R14-4: GCr of 1.0 / 1.0 with no building dimensions is rejected", () => {
  const page = calc({ gcrLateral: 1.0, gcrUplift: 1.0 });
  const e = expected({ gcrLateral: 1.0, gcrUplift: 1.0 }), cap = expected({});
  assert.equal(resultShown(page), false,
    `GCr 1.0/1.0 was accepted with nothing to justify it: Fh ${e.Fh.toFixed(0)} lb instead of ${cap.Fh.toFixed(0)} lb, Fv ${e.Fv.toFixed(0)} lb instead of ${cap.Fv.toFixed(0)} lb`);
  assert.match(page.text("error-summary"), /building/i);
});

test("R14-4: a reduced GCr is accepted only on or above the linear reduction for the dimensions entered", () => {
  assert.ok(loadPage(HTML).has("building-b") && loadPage(HTML).has("building-l"), "the page has no building dimension inputs");
  // small unit on a large roof: Af / (B h) = 48 / 3000 = 0.016 < 0.1, so no reduction is available
  assert.equal(resultShown(calc({ gcrLateral: 1.5, buildingB: 100, buildingL: 80 })), false, "Af < 0.1 B h must keep GCr = 1.9");
  // large screen-like unit: B h = 10 x 30 = 300 sf, Af = 165 sf, ratio 0.55 -> 1.9 - 0.9 (0.55 - 0.1) / 0.9 = 1.45
  const big = { areaLateral: 165, areaPlan: 48, unitHeight: 6, baseDim: 2, buildingB: 10, buildingL: 12 };
  let page = calc({ ...big, gcrLateral: 1.45 });
  assert.equal(resultShown(page), true, "GCr 1.45 is exactly on the reduction line and must be accepted");
  close(results(page).Fh, expected({ ...big, gcrLateral: 1.45 }).Fh, 1e-13, "Fh with the permitted reduced GCr (lb)");
  assert.equal(resultShown(calc({ ...big, gcrLateral: 1.44 })), false, "GCr 1.44 is below the line and must be rejected");
  // uplift: B L = 120 sf, Ar = 48 sf, ratio 0.4 -> 1.5 - 0.5 (0.4 - 0.1) / 0.9 = 1.3333
  assert.equal(resultShown(calc({ ...big, gcrUplift: 1.34 })), true);
  assert.equal(resultShown(calc({ ...big, gcrUplift: 1.33 })), false);
  // equipment face as large as the building face: 1.0 is the floor
  assert.equal(resultShown(calc({ ...big, areaLateral: 300, gcrLateral: 1.0 })), true);
  // the Sec. 29.4.1 values themselves never need building dimensions
  assert.equal(resultShown(calc({})), true);
});

test("R14-4: Kd below 0.85 is rejected instead of silently scaling every force", () => {
  const page = calc({ kd: 0.5 });
  assert.equal(resultShown(page), false, "Kd = 0.50 was accepted without any warning (forces 41% low)");
  assert.equal(resultShown(calc({ kd: 0.85 })), true);
  assert.equal(resultShown(calc({ kd: 1.0 })), true);
});

/* =====================================================================================
 * R14-m2  D + 0.6W must not produce a stability pass that 0.6D + 0.6W does not
 * ===================================================================================== */
test("R14-m2: stability verdicts do not depend on choosing the larger dead-load factor", () => {
  const heavy = { weight: 12000 };
  const min = calc({ ...heavy, combo: "asd_06" }), max = calc({ ...heavy, combo: "asd_10" });
  assert.equal(sliding(min), "Anchorage required");
  assert.equal(sliding(max), sliding(min), 'selecting "D + 0.6W" turned the sliding check into "OK without anchorage"');
  assert.equal(overturning(max), overturning(min));
  const e = expected({ ...heavy, combo: "asd_10" }, 0.6); // statics with the governing 0.6 D
  close(results(max).mResist, e.Mres, 1e-12, "resisting moment uses 0.6 D (lb-ft)");
  close(results(max).slideResist, e.slideRes, 1e-12, "sliding resistance uses 0.6 D (lb)");
});

/* =====================================================================================
 * R14-m3  Face area that does not match the unit height raises a note
 * ===================================================================================== */
test("R14-m3: changing the unit height without the face area is flagged", () => {
  // unit A's 32 sf face left in place after the height was changed from 3 ft to 6 ft
  const stale = calc({ areaPlan: 48, baseDim: 6, curbHeight: 1, unitHeight: 6, areaLateral: 32 });
  const consistent = calc({ areaPlan: 48, baseDim: 6, curbHeight: 1, unitHeight: 6, areaLateral: 56 });
  close(results(stale).Fh / results(consistent).Fh, 32 / 56, 1e-13, "lateral force is 43% low with the stale face area");
  assert.match(stale.text("result-warnings"), /face implied/, "no note although Af is 33% below the (Ar / b) x hu face");
  assert.doesNotMatch(consistent.text("result-warnings"), /face implied/);
});
