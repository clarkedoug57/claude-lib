/**
 * holdings.js — v0.9.0 (PCC R-1206): is an investment account's holdings table right?
 *
 * class: utility. Zero dependencies. Knows no issuer and no app.
 *
 * A cash ledger proves itself: opening + every line = closing. A holdings table has no such chain,
 * because most issuers print only the closing one. It proves itself three other ways, all of them
 * arithmetic on the statement's own figures:
 *
 *   1. each holding   quantity × price = market value, within what rounding the printed price and
 *                     quantity allows — so a quantity off by one share, or a digit misread in any of
 *                     the three, does not fit. A bond's price is per 100 of par, so ÷ 100 is the other
 *                     form that fits.
 *   2. the table      the market values (with the cash, when the issuer counts it) add up to the
 *                     printed total, to the cent; the book costs likewise when their total is printed —
 *                     so a holding missed, or read twice, does not fit.
 *   3. the activity   the shares held at the start, worked back from the close through the period's
 *                     lines, are never below zero; and they equal the opening table when one is printed.
 *
 * What cannot be proven to the share is returned in `unproven`, never silently passed: a holding with no
 * price or market value printed, and one whose price is printed so coarsely that its rounding is worth
 * more than a share (10,000 units at "1.23" worth 12,345.00).
 */

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
const CENT = 0.0101;

export const QUANTITY_TOLERANCE = 0.0001;

/** How many decimals a number carries, capped at 6. */
function decimalsOf(n) {
  for (let d = 0; d < 6; d += 1) if (Math.abs(Number(n) * 10 ** d - Math.round(Number(n) * 10 ** d)) < 1e-6) return d;
  return 6;
}

/**
 * Does quantity × price give the printed market value, and on which basis: per 1, or per 100 (a bond)?
 * A price is printed to at least two decimals and rounded at its last; a fractional quantity is rounded
 * at its last, never taken as coarser than three (579.8 may be 579.800); a whole quantity is exact.
 * @returns {{ value: number, per: 1|100, toTheShare: boolean } | null}  null: neither basis fits
 */
export function valueOf({ quantity, price, marketValue }) {
  if (price == null || marketValue == null) return null;
  const qd = decimalsOf(quantity);
  const quantitySlack = qd === 0 ? 0 : Math.abs(price) * 0.5 * 10 ** -Math.max(3, qd);
  const priceSlack = Math.abs(quantity) * 0.5 * 10 ** -Math.max(2, decimalsOf(price));
  for (const per of [1, 100]) {
    const value = (quantity * price) / per;
    const off = Math.abs(value - marketValue);
    const exact = off <= CENT + quantitySlack / per;
    if (exact || off <= CENT + (quantitySlack + priceSlack) / per) {
      return { value: round2(value), per, toTheShare: exact || quantitySlack + priceSlack < Math.abs(price) / 2 };
    }
  }
  return null;
}

const tokens = (s) => String(s ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

/**
 * Are two printed securities the same one? By symbol when both print one; otherwise by name, when every
 * word of the shorter is in the longer — an activity line wraps and adds words ("Systematic Buy MAPLE
 * INDEX FUND") that the holdings table does not. A code of 4+ that only one of them gives apart, and the
 * other still carries inside its name, is the same code.
 */
export function sameSecurity(a, b) {
  if (a.symbol && b.symbol) return a.symbol.toUpperCase() === b.symbol.toUpperCase();
  const ta = tokens(a.name); const tb = tokens(b.name);
  const code = (a.symbol || b.symbol || '').toUpperCase();
  if (code.length >= 4 && (a.symbol ? tb : ta).includes(code)) return true;
  if (ta.length === 0 || tb.length === 0) return false;
  const [short, long] = ta.length <= tb.length ? [ta, new Set(tb)] : [tb, new Set(ta)];
  return short.every((t) => long.has(t));
}

/** The one entry of `list` that is this security: the same symbol first, then the longest shared name. Null when none, or when two fit equally. */
export function matchSecurity(list, security) {
  const same = (list || []).filter((x) => sameSecurity(x, security));
  if (same.length <= 1) return same[0] ?? null;
  const bySymbol = same.filter((x) => x.symbol && security.symbol);
  if (bySymbol.length === 1) return bySymbol[0];
  const words = new Set(tokens(security.name));
  const scored = same.map((x) => ({ x, shared: new Set(tokens(x.name).filter((t) => words.has(t))).size })).sort((p, q) => q.shared - p.shared);
  return scored[0].shared > scored[1].shared ? scored[0].x : null;
}

/**
 * Prove a section's holdings. PURE.
 * @param {object} positions  a section's `positions` (statement-model)
 * @param {number} cash       the section's closing cash balance
 * @returns {{ ok: boolean, failures: string[], unproven: string[], opening: { name, symbol, quantity }[] }}
 *   opening: what was held at the start, worked back through the activity (a security sold out in the
 *   period is included)
 */
export function checkHoldings(positions, cash = 0) {
  const failures = [];
  const unproven = [];
  const closing = positions?.closing || [];

  closing.forEach((p, i) => {
    const twin = closing.findIndex((q, j) => j < i && p.symbol && q.symbol && q.symbol.toUpperCase() === p.symbol.toUpperCase());
    if (twin >= 0) failures.push(`holding ${i + 1} "${p.name}" and holding ${twin + 1} "${closing[twin].name}" carry the same symbol ${p.symbol}`);
    if (p.price == null || p.marketValue == null) { unproven.push(p.name); return; }
    const v = valueOf(p);
    if (!v) failures.push(`holding "${p.name}": ${p.quantity} × ${p.price} = ${round2(p.quantity * p.price)} (${round2((p.quantity * p.price) / 100)} if priced per 100); the printed market value is ${p.marketValue}`);
    else if (!v.toTheShare) unproven.push(p.name);
  });

  const total = positions?.total || null;
  const addsTo = (what, sum, printed) => {
    const withCash = round2(sum + (Number(cash) || 0));
    if (Math.abs(sum - printed) > 0.005 && Math.abs(withCash - printed) > 0.005) failures.push(`the holdings' ${what} add to ${sum} (${withCash} with the cash); the printed total is ${printed}`);
  };
  if (total) {
    addsTo('market values', round2(closing.reduce((s, p) => s + (p.marketValue || 0), 0)), total.marketValue);
    if (total.bookCost != null && closing.every((p) => p.bookCost != null)) addsTo('book costs', round2(closing.reduce((s, p) => s + p.bookCost, 0)), total.bookCost);
  }

  // Work each security back to the start of the period.
  const held = closing.map((p) => ({ name: p.name, symbol: p.symbol, quantity: p.quantity, end: p.quantity }));
  for (const a of positions?.activity || []) {
    if (!a.quantity) continue;
    let h = matchSecurity(held, a);
    if (!h) { h = { name: a.name, symbol: a.symbol, quantity: 0, end: 0 }; held.push(h); }
    h.quantity = round6(h.quantity - a.quantity);
  }
  for (const h of held) {
    if (h.end >= 0 && h.quantity < -QUANTITY_TOLERANCE) failures.push(`"${h.name}": the period's lines add ${round6(h.end - h.quantity)} shares and only ${h.end} are held at the end`);
  }
  const printed = positions?.opening ?? null;
  if (printed) {
    for (const h of held) {
      const was = matchSecurity(printed, h)?.quantity ?? 0;
      if (Math.abs(was - h.quantity) > QUANTITY_TOLERANCE) failures.push(`"${h.name}": ${was} at the start and the period's lines do not give the ${h.end} held at the end`);
    }
    for (const o of printed) if (o.quantity && !matchSecurity(held, o)) failures.push(`"${o.name}": ${o.quantity} held at the start, none at the end, and no line says where they went`);
  }
  return {
    ok: failures.length === 0, failures, unproven,
    opening: held.filter((h) => Math.abs(h.quantity) > QUANTITY_TOLERANCE).map(({ name, symbol, quantity }) => ({ name, symbol, quantity })),
  };
}
