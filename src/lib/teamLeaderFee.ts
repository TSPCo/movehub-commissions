// Team leader fee: a per-completion fee on every Move Hub completion in a
// calendar month, in tiered bands that reset each month (see
// TeamLeaderFeeScheme in schema.prisma). Pure functions only — no database —
// so the maths is unit-tested in teamLeaderFee.test.ts; teamLeaderFeeDb.ts
// loads the inputs.

export type Band = { upTo: number | null; ratePence: number };

export type BandPortion = { from: number; to: number; count: number; ratePence: number; pence: number };

/** Sam's scale (2026-11): first 200 at £9, 201–300 at £10, 301+ at £11. Used as the form default. */
export const DEFAULT_BANDS: Band[] = [
  { upTo: 200, ratePence: 900 },
  { upTo: 300, ratePence: 1000 },
  { upTo: null, ratePence: 1100 },
];

/**
 * Validates bands from the database or a form: at least one, whole-number
 * ascending upper limits, non-negative whole-pence rates, and only the last
 * band open-ended. Returns an error message, or null if valid.
 */
export function bandsError(bands: unknown): string | null {
  if (!Array.isArray(bands) || bands.length === 0) return "Add at least one band";
  let prev = 0;
  for (const [i, b] of bands.entries()) {
    const last = i === bands.length - 1;
    if (!b || typeof b !== "object") return "Invalid band";
    const { upTo, ratePence } = b as Band;
    if (!Number.isInteger(ratePence) || ratePence < 0) return `Band ${i + 1}: rate must be a whole number of pence, 0 or more`;
    if (last) {
      if (upTo !== null) return "The last band must have no upper limit (it covers everything above the band before it)";
    } else {
      if (!Number.isInteger(upTo) || (upTo as number) <= prev) return `Band ${i + 1}: upper limit must be a whole number above ${prev}`;
      prev = upTo as number;
    }
  }
  return null;
}

export function parseBands(json: unknown): Band[] {
  const err = bandsError(json);
  if (err) throw new Error(`Invalid team leader bands: ${err}`);
  return json as Band[];
}

/**
 * Tiered fee for a month's completion count: each band's rate applies only to
 * the completions that fall inside it. 250 completions on the default scale =
 * 200 × £9 + 50 × £10 = £2,300.
 */
export function tieredFee(count: number, bands: Band[]): { totalPence: number; portions: BandPortion[] } {
  const portions: BandPortion[] = [];
  let from = 1;
  for (const b of bands) {
    if (from > count) break;
    const to = b.upTo == null ? count : Math.min(b.upTo, count);
    const n = to - from + 1;
    if (n > 0) portions.push({ from, to, count: n, ratePence: b.ratePence, pence: n * b.ratePence });
    if (b.upTo == null) break;
    from = b.upTo + 1;
  }
  return { totalPence: portions.reduce((s, p) => s + p.pence, 0), portions };
}

const DAY = 86400000;

/**
 * The part of a calendar month the scheme covers, as [start, endExclusive),
 * or null if none of it. Dates are UTC midnights, same as monthRange().
 */
export function schemeWindowInMonth(
  scheme: { startDate: Date; endDate: Date | null },
  year: number,
  month: number
): { start: Date; endExclusive: Date } | null {
  const monthStart = Date.UTC(year, month - 1, 1);
  const monthEnd = Date.UTC(year, month, 1);
  const start = Math.max(monthStart, scheme.startDate.getTime());
  const end = Math.min(monthEnd, scheme.endDate ? scheme.endDate.getTime() + DAY : Infinity);
  return start < end ? { start: new Date(start), endExclusive: new Date(end) } : null;
}

/** Months (oldest first) from the scheme's start month through `untilYear/untilMonth`, trimmed to its end date. */
export function schemeMonths(scheme: { startDate: Date; endDate: Date | null }, untilYear: number, untilMonth: number) {
  const out: { year: number; month: number }[] = [];
  let y = scheme.startDate.getUTCFullYear();
  let m = scheme.startDate.getUTCMonth() + 1;
  while (y < untilYear || (y === untilYear && m <= untilMonth)) {
    if (schemeWindowInMonth(scheme, y, m)) out.push({ year: y, month: m });
    m++;
    if (m === 13) {
      m = 1;
      y++;
    }
  }
  return out;
}

const fmtPounds = (p: number) => `£${(p / 100).toFixed(2)}`;

/** "200 × £9.00 + 50 × £10.00" */
export function describePortions(portions: BandPortion[]) {
  return portions.map((p) => `${p.count} × ${fmtPounds(p.ratePence)}`).join(" + ");
}
