import { OpenBrokerError } from './errors.js';

/**
 * Small exact decimal helpers. Money and quantities are public strings and are
 * never routed through JavaScript floating point arithmetic.
 */

type DecimalInput = string | number;

interface Scaled {
  int: bigint;
  scale: number;
}

const DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function parse(input: DecimalInput): Scaled {
  const raw = typeof input === 'number' ? String(input) : input;
  if (typeof input === 'number' && !Number.isFinite(input)) {
    throw new OpenBrokerError('INVALID_INPUT', 'Decimal number must be finite.');
  }
  const text = raw.trim();
  if (!DECIMAL_PATTERN.test(text)) {
    throw new OpenBrokerError('INVALID_INPUT', 'Value is not a valid decimal number.');
  }

  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) {
    throw new OpenBrokerError('INVALID_INPUT', 'Value is not a valid decimal number.');
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2] ?? '';
  const fraction = match[3] ?? '';
  const exponent = match[4] === undefined ? 0 : Number.parseInt(match[4], 10);
  if (!Number.isSafeInteger(exponent)) {
    throw new OpenBrokerError('INVALID_INPUT', 'Decimal exponent is too large.');
  }

  let digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  if (digits.length === 0) digits = '0';
  let scale = fraction.length - exponent;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  return { int: sign * BigInt(digits), scale };
}

function format(value: Scaled): string {
  if (value.int === 0n) return '0';
  const negative = value.int < 0n;
  let digits = (negative ? -value.int : value.int).toString();
  if (value.scale === 0) return `${negative ? '-' : ''}${digits}`;
  if (digits.length <= value.scale) {
    digits = `${'0'.repeat(value.scale - digits.length + 1)}${digits}`;
  }
  const whole = digits.slice(0, -value.scale);
  const fraction = digits.slice(-value.scale).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction.length > 0 ? `.${fraction}` : ''}`;
}

function align(left: Scaled, right: Scaled): [bigint, bigint, number] {
  if (left.scale === right.scale) return [left.int, right.int, left.scale];
  if (left.scale < right.scale) {
    return [left.int * 10n ** BigInt(right.scale - left.scale), right.int, right.scale];
  }
  return [left.int, right.int * 10n ** BigInt(left.scale - right.scale), left.scale];
}

/** Convert a broker number or numeric string to a normalized decimal string. */
export function toDecimal(value: DecimalInput): string {
  return format(parse(value));
}

export function addDecimals(left: DecimalInput, right: DecimalInput): string {
  const a = parse(left);
  const b = parse(right);
  const [ai, bi, scale] = align(a, b);
  return format({ int: ai + bi, scale });
}

export function subtractDecimals(left: DecimalInput, right: DecimalInput): string {
  const a = parse(left);
  const b = parse(right);
  const [ai, bi, scale] = align(a, b);
  return format({ int: ai - bi, scale });
}

export function multiplyDecimals(left: DecimalInput, right: DecimalInput): string {
  const a = parse(left);
  const b = parse(right);
  return format({ int: a.int * b.int, scale: a.scale + b.scale });
}

export function absDecimal(value: DecimalInput): string {
  const parsed = parse(value);
  return format({ int: parsed.int < 0n ? -parsed.int : parsed.int, scale: parsed.scale });
}

export function isNegativeDecimal(value: DecimalInput): boolean {
  return parse(value).int < 0n;
}
