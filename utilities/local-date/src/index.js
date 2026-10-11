/**
 * local-date — what day it is, in one place, for one named zone.
 *
 * Measured in Portfolio Command Center (R-673, S272): about 85 sites worked out
 * "today" as `new Date().toISOString().slice(0, 10)` — the date in UTC, which runs
 * hours ahead of the user's evening — so from 8 pm the app believed it was
 * tomorrow. The fix was one rule; this package is that rule with the zone as a
 * PARAMETER, so a second app in another city gets the same guarantee: the
 * answer never depends on the clock zone of the machine running the code —
 * browser, serverless function and test all agree.
 *
 *   localDate(zone)  → { dateISO(instant), todayISO(now), daysAgoISO(n, now), todayParts(now) }
 *       zone is an IANA name ('America/Toronto'); a zone Intl does not know throws at
 *       construction, never silently at the first call.
 *
 * And arithmetic on dates that are ALREADY written down — exact, whole days in UTC,
 * no zone involved because the date is the data's, not today's:
 *
 *   addDaysISO(iso, n)        a written-down date plus n days (negative goes back)
 *   ymd(d)                    the YYYY-MM-DD of a stored date or timestamp ('' when none)
 *   toMs(d)                   epoch ms at UTC midnight (NaN when unreadable)
 *   daysBetween(a, b)         whole days from a to b, negative when b is earlier
 *   monthOf(d)                'YYYY-MM'
 *   monthNumberOf(d)          1–12, or null
 *   ymFromParts(y, m)         'YYYY-MM'
 *   ymdFromParts(y, m, dom)   'YYYY-MM-DD', the day clamped to the month's length
 *
 * Pure. Imports nothing.
 */

const DAY_MS = 86400000;

/** The calendar date (YYYY-MM-DD) in `zone` at `instant` (a Date or epoch ms); null for an invalid instant. */
export function dateInZoneISO(zone, instant = new Date()) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(formatterFor(zone).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

const formatters = new Map();
function formatterFor(zone) {
  let f = formatters.get(zone);
  if (!f) {
    // en-CA prints year-month-day in that order with two-digit month and day.
    f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(zone, f);
  }
  return f;
}

/**
 * The "today" functions for one zone. An unknown zone throws here, at construction.
 * `now` on each is for tests and callers that hold a clock.
 */
export function localDate(zone) {
  if (typeof zone !== 'string' || !zone) throw new TypeError('localDate: a zone name is required (an IANA name such as "America/Toronto")');
  formatterFor(zone);   // throws RangeError on a zone Intl does not know
  const todayISO = (now = new Date()) => dateInZoneISO(zone, now);
  return {
    zone,
    dateISO: (instant = new Date()) => dateInZoneISO(zone, instant),
    todayISO,
    daysAgoISO: (n, now = new Date()) => addDaysISO(todayISO(now), -Number(n)),
    todayParts: (now = new Date()) => {
      const [y, m, d] = todayISO(now).split('-').map(Number);
      return { year: y, month: m, day: d };
    },
  };
}

// ── arithmetic on dates that are already written down ──────────────────────

export function addDaysISO(iso, n) {
  const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + Number(n) * DAY_MS).toISOString().slice(0, 10);
}

export function ymd(d) {
  return String(d ?? '').slice(0, 10);
}

export function toMs(d) {
  return d instanceof Date ? d.getTime() : Date.parse(`${ymd(d)}T00:00:00Z`);
}

export function daysBetween(a, b) {
  return Math.round((toMs(b) - toMs(a)) / DAY_MS);
}

export function monthOf(d) {
  return ymd(d).slice(0, 7);
}

export function monthNumberOf(d) {
  const m = Number(ymd(d).slice(5, 7));
  return m >= 1 && m <= 12 ? m : null;
}

export function ymFromParts(y, m) {
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function ymdFromParts(y, m, dom) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, last)).padStart(2, '0')}`;
}
