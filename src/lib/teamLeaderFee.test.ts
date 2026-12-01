import { test } from "node:test";
import assert from "node:assert/strict";
import { bandsError, DEFAULT_BANDS, describePortions, schemeMonths, schemeWindowInMonth, tieredFee } from "./teamLeaderFee";

test("tiered fee: only completions inside each band get that band's rate", () => {
  assert.equal(tieredFee(0, DEFAULT_BANDS).totalPence, 0);
  assert.equal(tieredFee(1, DEFAULT_BANDS).totalPence, 900);
  assert.equal(tieredFee(200, DEFAULT_BANDS).totalPence, 180000);
  assert.equal(tieredFee(201, DEFAULT_BANDS).totalPence, 181000);
  assert.equal(tieredFee(250, DEFAULT_BANDS).totalPence, 230000);
  assert.equal(tieredFee(300, DEFAULT_BANDS).totalPence, 280000);
  // 200×9 + 100×10 + 50×11 = 1800 + 1000 + 550
  const r = tieredFee(350, DEFAULT_BANDS);
  assert.equal(r.totalPence, 335000);
  assert.deepEqual(r.portions.map((p) => [p.from, p.to, p.count]), [[1, 200, 200], [201, 300, 100], [301, 350, 50]]);
  assert.equal(describePortions(r.portions), "200 × £9.00 + 100 × £10.00 + 50 × £11.00");
});

test("a single open-ended band is a flat rate", () => {
  assert.equal(tieredFee(42, [{ upTo: null, ratePence: 500 }]).totalPence, 21000);
});

test("band validation", () => {
  assert.equal(bandsError(DEFAULT_BANDS), null);
  assert.match(bandsError([])!, /at least one/);
  assert.match(bandsError([{ upTo: 200, ratePence: 900 }])!, /last band/);
  assert.match(bandsError([{ upTo: 200, ratePence: 900 }, { upTo: 100, ratePence: 1000 }, { upTo: null, ratePence: 1 }])!, /above 200/);
  assert.match(bandsError([{ upTo: null, ratePence: 9.5 }])!, /whole number of pence/);
});

const d = (s: string) => new Date(`${s}T00:00:00Z`);

test("first month only counts from the start date; later months are whole", () => {
  const scheme = { startDate: d("2026-11-16"), endDate: null };
  assert.deepEqual(schemeWindowInMonth(scheme, 2026, 11), { start: d("2026-11-16"), endExclusive: d("2026-12-01") });
  assert.deepEqual(schemeWindowInMonth(scheme, 2026, 12), { start: d("2026-12-01"), endExclusive: d("2027-01-01") });
  assert.equal(schemeWindowInMonth(scheme, 2026, 10), null);
  assert.deepEqual(schemeMonths(scheme, 2027, 2), [
    { year: 2026, month: 11 },
    { year: 2026, month: 12 },
    { year: 2027, month: 1 },
    { year: 2027, month: 2 },
  ]);
});

test("end date is inclusive and stops later months", () => {
  const scheme = { startDate: d("2026-11-16"), endDate: d("2027-01-10") };
  assert.deepEqual(schemeWindowInMonth(scheme, 2027, 1), { start: d("2027-01-01"), endExclusive: d("2027-01-11") });
  assert.deepEqual(schemeMonths(scheme, 2027, 6).map((m) => m.month), [11, 12, 1]);
  // Ended before it started: never applies.
  assert.deepEqual(schemeMonths({ startDate: d("2026-11-16"), endDate: d("2026-11-15") }, 2027, 6), []);
});
