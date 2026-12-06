/**
 * Exact integer-paise money arithmetic and BigInt rational Fraction arithmetic.
 * Non-negotiable principle #4: No floats for money anywhere.
 * Non-negotiable principle #6: ROUND_HALF_UP to 0.01 (nearest integer paise).
 */

export type Paise = number; // safe integer representing INR * 100

/**
 * Compute floor/round_half_up of (numerator / denominator) as an integer (BigInt).
 * Rounds exact halfway (.5) away from zero (standard commercial ROUND_HALF_UP).
 */
export function divRoundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error('Division by zero in money calculation');
  }
  let num = numerator;
  let den = denominator;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const negative = num < 0n;
  const absNum = negative ? -num : num;
  const q = absNum / den;
  const r = absNum % den;
  const rounded = r * 2n >= den ? q + 1n : q;
  return negative ? -rounded : rounded;
}

/**
 * Exact decimal quantization to 2 decimal places (returns integer paise) using ROUND_HALF_UP.
 * Accepts exact decimal strings (e.g. "0.125", "12.50") or exact rational numerator/denominator.
 * q2("0.125") => 13 paise (₹0.13)
 * q2("0.135") => 14 paise (₹0.14)
 */
export function q2FromString(decimalStr: string): Paise {
  const s = decimalStr.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!match) {
    throw new Error(`Invalid decimal string: ${decimalStr}`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  const scale = 10n ** BigInt(fracPart.length);
  const raw = BigInt(intPart + fracPart);
  // Convert to paise = raw * 100 / scale with ROUND_HALF_UP
  const paiseBig = divRoundHalfUpBigInt(sign * raw * 100n, scale);
  return Number(paiseBig);
}

/**
 * Convert a decimal rupee number or string into integer paise using ROUND_HALF_UP.
 * Prefer string inputs when exact decimal literals are known.
 */
export function q2(value: string | number): Paise {
  if (typeof value === 'string') {
    return q2FromString(value);
  }
  if (!Number.isFinite(value)) {
    throw new Error(`Non-finite monetary value: ${value}`);
  }
  // Convert JS number via fixed precision decimal representation cleanly
  return q2FromString(value.toPrecision(15).replace(/\.?0+$/, ''));
}

/**
 * Multiply integer paise by a ratio (num / den) and round HALF_UP to integer paise.
 */
export function mulDivPaise(paise: Paise, num: number | bigint, den: number | bigint): Paise {
  const result = divRoundHalfUpBigInt(
    BigInt(Math.trunc(paise)) * BigInt(num),
    BigInt(den),
  );
  return Number(result);
}

/**
 * Format integer paise to plain decimal INR string, e.g. 100000 => "1000.00"
 */
export function formatPlainInr(paise: Paise): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${neg ? '-' : ''}${rupees}.${String(rem).padStart(2, '0')}`;
}

/**
 * Format integer paise using Indian numbering system grouping:
 * e.g. 123456750 => "₹12,34,567.50", 494550 => "₹4,945.50"
 */
export function formatInr(paise: Paise): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupeesStr = String(Math.floor(abs / 100));
  const remStr = String(abs % 100).padStart(2, '0');

  let grouped: string;
  if (rupeesStr.length <= 3) {
    grouped = rupeesStr;
  } else {
    const last3 = rupeesStr.slice(-3);
    const rest = rupeesStr.slice(0, -3);
    const restGrouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${restGrouped},${last3}`;
  }
  return `${neg ? '-' : ''}₹${grouped}.${remStr}`;
}

/**
 * Exact rational number using BigInt (equivalent to Python fractions.Fraction).
 */
export class Fraction {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint | number, den: bigint | number = 1n) {
    let n = typeof num === 'bigint' ? num : BigInt(Math.trunc(num));
    let d = typeof den === 'bigint' ? den : BigInt(Math.trunc(den));
    if (d === 0n) {
      throw new Error('Fraction denominator cannot be zero');
    }
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcdBigInt(n < 0n ? -n : n, d);
    this.num = n / g;
    this.den = d / g;
  }

  static fromString(s: string): Fraction {
    const clean = s.trim();
    if (clean.includes('/')) {
      const [a, b] = clean.split('/');
      return new Fraction(BigInt(a), BigInt(b));
    }
    const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(clean);
    if (!match) {
      throw new Error(`Invalid numeric string for Fraction: ${s}`);
    }
    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2];
    const fracPart = match[3] ?? '';
    const scale = 10n ** BigInt(fracPart.length);
    return new Fraction(sign * BigInt(intPart + fracPart), scale);
  }

  add(other: Fraction): Fraction {
    return new Fraction(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  sub(other: Fraction): Fraction {
    return new Fraction(this.num * other.den - other.num * this.den, this.den * other.den);
  }

  mul(other: Fraction): Fraction {
    return new Fraction(this.num * other.num, this.den * other.den);
  }

  div(other: Fraction): Fraction {
    return new Fraction(this.num * other.den, this.den * other.num);
  }

  equals(other: Fraction): boolean {
    return this.num === other.num && this.den === other.den;
  }

  isInteger(): boolean {
    return this.den === 1n;
  }

  toNumber(): number {
    return Number(this.num) / Number(this.den);
  }

  toInt(): number {
    if (!this.isInteger()) {
      throw new Error(`Fraction ${this.toString()} is not an integer`);
    }
    return Number(this.num);
  }

  isPositive(): boolean {
    return this.num > 0n;
  }

  isZeroOrNegative(): boolean {
    return this.num <= 0n;
  }

  gt(other: Fraction): boolean {
    return this.num * other.den > other.num * this.den;
  }

  toString(): string {
    if (this.den === 1n) return this.num.toString();
    return `${this.num}/${this.den}`;
  }

  formatFriendly(): string {
    if (this.den === 1n) return this.num.toString();
    const whole = this.num / this.den;
    const rem = (this.num < 0n ? -this.num : this.num) % this.den;
    if (rem === 1n && this.den === 2n) return whole === 0n ? '0.5' : `${whole}.5`;
    if (rem === 1n && this.den === 4n) return whole === 0n ? '0.25' : `${whole}.25`;
    if (rem === 3n && this.den === 4n) return whole === 0n ? '0.75' : `${whole}.75`;
    return Number(this.toNumber().toFixed(3)).toString();
  }
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}
