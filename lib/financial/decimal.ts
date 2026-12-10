import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -12, toExpPos: 24 });

export function decimal(value: string | number | Decimal): Decimal {
  const parsed = new Decimal(value);
  if (!parsed.isFinite()) throw new Error('Amount must be a finite decimal.');
  return parsed;
}

export function money(value: string | number | Decimal): Decimal {
  return decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function quantity(value: string | number | Decimal, precision = 3): Decimal {
  const parsed = decimal(value);
  if (parsed.decimalPlaces() > precision) throw new Error(`Quantity supports at most ${precision} decimal places.`);
  return parsed;
}

export function decimalString(value: string | number | Decimal, precision = 8): string {
  return decimal(value).toDecimalPlaces(precision, Decimal.ROUND_HALF_UP).toFixed(precision);
}
