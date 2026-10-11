/**
 * currency — one conversion rule into the app's base currency.
 *
 * Measured in Portfolio Command Center (R-714, S284): `toCAD` was written in four
 * services and one serverless lib, and two more services carried closures of it.
 * The rule is the same everywhere a two-currency book is kept: an amount in the
 * FOREIGN currency is multiplied by the foreign→base rate; anything else is
 * already in the base currency; a missing amount is 0; a missing rate is 1 (the
 * figure is then shown unconverted rather than lost — the caller decides whether
 * a missing rate is an error).
 *
 *   toBaseCurrency(amount, currency, rate, { foreign })
 *       foreign  the ISO code of the one currency that needs converting ('USD');
 *                required — the library does not guess an app's second currency.
 *
 * Pure. Imports nothing.
 */

export function toBaseCurrency(amount, currency, rate, { foreign } = {}) {
  if (typeof foreign !== 'string' || !foreign) throw new TypeError('toBaseCurrency: name the foreign currency ({ foreign: "USD" })');
  const a = Number(amount);
  if (!Number.isFinite(a)) return 0;
  return String(currency || '').toUpperCase() === foreign.toUpperCase() ? a * (Number(rate) || 1) : a;
}
