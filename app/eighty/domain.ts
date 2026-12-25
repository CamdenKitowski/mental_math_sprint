/**
 * Pure domain logic for the "80 in 8" quiz: question generation, answer
 * scoring, and validation of stored attempts. No browser or React imports.
 *
 * Every value is an exact rational (integer numerator over positive integer
 * denominator, reduced). Answers are never computed in floating point.
 */

import { EIGHTY_SKILLS, OPERATION_SYMBOLS, skillId, skillParts } from "./labels.ts";
import {
  EIGHTY_DURATION_MS,
  EIGHTY_NUMBER_KINDS,
  EIGHTY_OPERATIONS,
  EIGHTY_OPTION_COUNT,
  EIGHTY_QUESTION_COUNT,
  EIGHTY_UNANSWERED_PENALTY,
  type EightyAnswer,
  type EightyAnswerStatus,
  type EightyAttempt,
  type EightyNumberKind,
  type EightyOperation,
  type EightyQuestion,
  type EightyQuestionShape,
  type EightyScoring,
  type EightySettings,
  type EightySkillId,
  type EightyTotals,
} from "./types.ts";

/** Returns a number in [0, 1). */
export type RandomSource = () => number;

/* ------------------------------------------------------------------------
 * Randomness
 * ---------------------------------------------------------------------- */

function readRandom(rng: RandomSource): number {
  const value = rng();
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("Random source must return a number from 0 (inclusive) to 1 (exclusive).");
  }
  return value;
}

function randomInt(rng: RandomSource, min: number, max: number): number {
  return min + Math.floor(readRandom(rng) * (max - min + 1));
}

function chance(rng: RandomSource, probability: number): boolean {
  return readRandom(rng) < probability;
}

function pick<T>(rng: RandomSource, items: readonly T[]): T {
  return items[Math.floor(readRandom(rng) * items.length)];
}

function pickWeighted<T extends { readonly weight: number }>(
  rng: RandomSource,
  items: readonly T[],
): T {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let roll = readRandom(rng) * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll < 0) return item;
  }
  return items[items.length - 1];
}

function shuffled<T>(rng: RandomSource, items: readonly T[]): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = randomInt(rng, 0, index);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/** An integer in [min, max] that is not a multiple of 10. */
function randomUnrounded(rng: RandomSource, min: number, max: number): number {
  const value = randomInt(rng, min, max);
  if (value % 10 !== 0) return value;
  return value < max ? value + 1 : value - 1;
}

function createId(prefix: string, timeMs: number, rng: RandomSource): string {
  const timestamp = Math.max(0, Math.trunc(timeMs)).toString(36);
  const randomPart = Math.floor(readRandom(rng) * 0x1_0000_0000)
    .toString(36)
    .padStart(7, "0");
  return `${prefix}-${timestamp}-${randomPart}`;
}

/* ------------------------------------------------------------------------
 * Exact rationals
 * ---------------------------------------------------------------------- */

interface Rational {
  readonly n: number;
  readonly d: number;
}

function gcd(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b !== 0) {
    [a, b] = [b, a % b];
  }
  return a;
}

function lcm(left: number, right: number): number {
  return (left / gcd(left, right)) * right;
}

function ratio(numerator: number, denominator = 1): Rational {
  if (denominator === 0) {
    throw new RangeError("A rational cannot have a zero denominator.");
  }
  const sign = denominator < 0 ? -1 : 1;
  const divisor = gcd(numerator, denominator) || 1;
  return { n: (sign * numerator) / divisor, d: (sign * denominator) / divisor };
}

function decimal(mantissa: number, places: number): Rational {
  return ratio(mantissa, 10 ** places);
}

function compare(left: Rational, right: Rational): number {
  return left.n * right.d - right.n * left.d;
}

function applyOperation(operation: EightyOperation, a: Rational, b: Rational): Rational {
  switch (operation) {
    case "addition":
      return ratio(a.n * b.d + b.n * a.d, a.d * b.d);
    case "subtraction":
      return ratio(a.n * b.d - b.n * a.d, a.d * b.d);
    case "multiplication":
      return ratio(a.n * b.n, a.d * b.d);
    case "division":
      return ratio(a.n * b.d, a.d * b.n);
  }
}

const MAX_DECIMAL_PLACES = 3;

/** Digits after the point needed to write the value exactly, or null if more than 3. */
function decimalPlaces(value: Rational): number | null {
  for (let places = 0; places <= MAX_DECIMAL_PLACES; places += 1) {
    if (10 ** places % value.d === 0) return places;
  }
  return null;
}

/** "18", "2.5", "0.075": no trailing zeros, no thousands separators. */
function formatDecimal(value: Rational): string {
  const places = decimalPlaces(value);
  if (places === null) {
    throw new RangeError("Value does not terminate within three decimal places.");
  }
  const digits = String(value.n * (10 ** places / value.d)).padStart(places + 1, "0");
  return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

/** Reduced and improper ("11/8"); a whole value is written as an integer. */
function formatFraction(value: Rational): string {
  return value.d === 1 ? String(value.n) : `${value.n}/${value.d}`;
}

function formatValue(kind: EightyNumberKind, value: Rational): string {
  return kind === "fraction" ? formatFraction(value) : formatDecimal(value);
}

/* ------------------------------------------------------------------------
 * Operand generators, one per skill. Each returns the two operands of
 * `a op b`, or null when a draw should be thrown away and retried.
 * ---------------------------------------------------------------------- */

type Operands = readonly [Rational, Rational];
type OperandGenerator = (rng: RandomSource) => Operands | null;

function eitherOrder(rng: RandomSource, first: Rational, second: Rational): Operands {
  return chance(rng, 0.5) ? [first, second] : [second, first];
}

function integerAddition(rng: RandomSource): Operands | null {
  const roll = readRandom(rng);
  let a: number;
  let b: number;
  if (roll < 0.5) {
    a = randomInt(rng, 101, 999);
    b = randomInt(rng, 11, 99);
  } else if (roll < 0.85) {
    a = randomInt(rng, 101, 899);
    b = randomInt(rng, 101, 899);
  } else {
    a = randomInt(rng, 12, 99);
    b = randomInt(rng, 12, 99);
  }
  if (a % 10 === 0 || b % 10 === 0) return null;
  return eitherOrder(rng, ratio(a), ratio(b));
}

function integerSubtraction(rng: RandomSource): Operands | null {
  const roll = readRandom(rng);
  let a: number;
  let b: number;
  if (roll < 0.15) {
    a = pick(rng, [100, 200, 500, 1000]);
    b = randomInt(rng, 11, a - 11);
  } else if (roll < 0.55) {
    a = randomInt(rng, 101, 999);
    b = randomInt(rng, 11, 99);
  } else {
    a = randomInt(rng, 201, 999);
    b = randomInt(rng, 101, a - 11);
  }
  const difference = a - b;
  if (b % 10 === 0 || difference < 11 || difference === b) return null;
  return [ratio(a), ratio(b)];
}

function integerMultiplication(rng: RandomSource): Operands | null {
  const roll = readRandom(rng);
  let a: number;
  let b: number;
  if (roll < 0.5) {
    a = randomInt(rng, 12, 99);
    b = chance(rng, 0.3) ? pick(rng, [15, 25, 35, 45, 55, 75]) : randomInt(rng, 11, 29);
  } else if (roll < 0.75) {
    a = randomInt(rng, 101, 999);
    b = randomInt(rng, 2, 9);
  } else {
    a = randomInt(rng, 13, 99);
    b = randomInt(rng, 3, 9);
  }
  if (a % 10 === 0 || b % 10 === 0) return null;
  return eitherOrder(rng, ratio(a), ratio(b));
}

/** Built from divisor × quotient so the division is exact and the dividend has three digits. */
function integerDivision(rng: RandomSource): Operands | null {
  let divisor: number;
  let quotient: number;
  if (chance(rng, 0.55)) {
    divisor = randomInt(rng, 3, 9);
    quotient = randomInt(rng, Math.max(12, Math.ceil(100 / divisor)), Math.floor(999 / divisor));
  } else {
    divisor = randomInt(rng, 11, 45);
    quotient = randomInt(
      rng,
      Math.max(3, Math.ceil(100 / divisor)),
      Math.min(40, Math.floor(999 / divisor)),
    );
  }
  if (divisor % 10 === 0 || quotient % 10 === 0) return null;
  return [ratio(divisor * quotient), ratio(divisor)];
}

function decimalPair(rng: RandomSource): Operands {
  const roll = readRandom(rng);
  if (roll < 0.4) {
    return [decimal(randomUnrounded(rng, 101, 2999), 2), decimal(randomUnrounded(rng, 101, 2999), 2)];
  }
  if (roll < 0.7) {
    return [decimal(randomUnrounded(rng, 11, 999), 1), decimal(randomUnrounded(rng, 11, 999), 1)];
  }
  return eitherOrder(
    rng,
    decimal(randomUnrounded(rng, 11, 499), 1),
    decimal(randomUnrounded(rng, 101, 1999), 2),
  );
}

function decimalAddition(rng: RandomSource): Operands | null {
  return decimalPair(rng);
}

function decimalSubtraction(rng: RandomSource): Operands | null {
  if (chance(rng, 0.3)) {
    // A round number minus a decimal, e.g. 1000 − 386.25.
    const whole = pick(rng, [10, 20, 50, 100, 200, 500, 1000]);
    const places = pick(rng, [1, 2]);
    const scale = 10 ** places;
    return [ratio(whole), decimal(randomUnrounded(rng, (whole * scale) / 10, whole * scale - 1), places)];
  }
  const [first, second] = decimalPair(rng);
  const order = compare(first, second);
  if (order === 0) return null;
  return order > 0 ? [first, second] : [second, first];
}

function decimalMultiplication(rng: RandomSource): Operands | null {
  let firstMantissa: number;
  let secondMantissa: number;
  let firstPlaces: number;
  let secondPlaces: number;
  if (chance(rng, 0.5)) {
    // A quarter-style multiplier against a number it divides cleanly: 4.8 × 1.25, 2.4 × 0.75.
    secondMantissa = pick(rng, [25, 75, 125, 15, 35, 45, 5]);
    const step = secondMantissa === 125 ? 8 : secondMantissa === 25 || secondMantissa === 75 ? 4 : 2;
    firstMantissa = step * randomInt(rng, Math.ceil(12 / step), Math.floor(99 / step));
    firstPlaces = pick(rng, [0, 1]);
    secondPlaces = secondMantissa < 10 ? 1 : pick(rng, [1, 2]);
  } else {
    firstMantissa = randomInt(rng, 12, 99);
    secondMantissa = pick(rng, [2, 3, 4, 6, 7, 8, 9, 11, 12, 21]);
    firstPlaces = pick(rng, [0, 1]);
    secondPlaces = firstPlaces === 0 ? 1 : pick(rng, [0, 1]);
  }
  if (firstMantissa % 10 === 0) return null;
  return eitherOrder(rng, decimal(firstMantissa, firstPlaces), decimal(secondMantissa, secondPlaces));
}

const DECIMAL_DIVISORS: readonly (readonly [mantissa: number, places: number])[] = [
  [2, 1],
  [3, 1],
  [4, 1],
  [5, 1],
  [6, 1],
  [7, 1],
  [8, 1],
  [9, 1],
  [12, 1],
  [15, 1],
  [25, 1],
  [25, 2],
  [75, 2],
  [125, 2],
];

function decimalDivision(rng: RandomSource): Operands | null {
  const roll = readRandom(rng);
  let divisor: Rational;
  let quotient: Rational;
  if (roll < 0.45) {
    // Decimal divisor, whole quotient: 14.4 ÷ 0.6.
    const [mantissa, places] = pick(rng, DECIMAL_DIVISORS);
    divisor = decimal(mantissa, places);
    quotient = ratio(randomUnrounded(rng, 2, 60));
  } else if (roll < 0.75) {
    // Whole divisor, decimal quotient: 18.8 ÷ 8, 210 ÷ 12.
    divisor = ratio(pick(rng, [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15, 16]));
    quotient = chance(rng, 0.7)
      ? decimal(randomUnrounded(rng, 11, 250), 1)
      : decimal(5 * (2 * randomInt(rng, 10, 99) + 1), 2);
  } else {
    // Both decimal: 0.84 ÷ 0.7.
    divisor = decimal(pick(rng, [2, 3, 4, 6, 7, 8, 9, 12, 15]), 1);
    quotient = decimal(randomUnrounded(rng, 11, 99), 1);
  }
  const dividend = applyOperation("multiplication", divisor, quotient);
  if (dividend.n > 1000 * dividend.d) return null;
  return [dividend, divisor];
}

/** A reduced non-integer fraction with denominator 2..12. */
function randomFraction(rng: RandomSource, proper: boolean): Rational {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const denominator = randomInt(rng, 2, 12);
    const numerator = randomInt(rng, 1, proper ? denominator - 1 : 12);
    if (gcd(numerator, denominator) === 1) return ratio(numerator, denominator);
  }
  return ratio(1, 2);
}

const MAX_COMMON_DENOMINATOR = 40;

function fractionAddends(rng: RandomSource): Operands | null {
  const first = randomFraction(rng, !chance(rng, 0.15));
  const second = randomFraction(rng, true);
  if (first.d === second.d || lcm(first.d, second.d) > MAX_COMMON_DENOMINATOR) return null;
  return eitherOrder(rng, first, second);
}

function fractionSubtraction(rng: RandomSource): Operands | null {
  const pair = fractionAddends(rng);
  if (pair === null) return null;
  return compare(pair[0], pair[1]) > 0 ? pair : [pair[1], pair[0]];
}

function fractionMultiplication(rng: RandomSource): Operands | null {
  if (chance(rng, 0.25)) {
    const fraction = randomFraction(rng, true);
    const whole = randomInt(rng, 2, 24);
    if (fraction.n * whole > 96) return null;
    return eitherOrder(rng, fraction, ratio(whole));
  }
  const first = randomFraction(rng, false);
  const second = randomFraction(rng, false);
  if (first.n * second.n > 72 || first.d * second.d > 100) return null;
  return [first, second];
}

function fractionDivision(rng: RandomSource): Operands | null {
  const first = randomFraction(rng, false);
  if (chance(rng, 0.2)) {
    return [first, ratio(randomInt(rng, 2, 9))];
  }
  const second = randomFraction(rng, false);
  if (first.n * second.d > 100 || first.d * second.n > 100) return null;
  return [first, second];
}

const OPERAND_GENERATORS: Readonly<Record<EightySkillId, OperandGenerator>> = {
  "integer-addition": integerAddition,
  "integer-subtraction": integerSubtraction,
  "integer-multiplication": integerMultiplication,
  "integer-division": integerDivision,
  "decimal-addition": decimalAddition,
  "decimal-subtraction": decimalSubtraction,
  "decimal-multiplication": decimalMultiplication,
  "decimal-division": decimalDivision,
  "fraction-addition": fractionAddends,
  "fraction-subtraction": fractionSubtraction,
  "fraction-multiplication": fractionMultiplication,
  "fraction-division": fractionDivision,
};

/* ------------------------------------------------------------------------
 * Equations
 * ---------------------------------------------------------------------- */

/** `a op b = c`. */
interface Equation {
  readonly a: Rational;
  readonly b: Rational;
  readonly c: Rational;
}

function isOne(value: Rational): boolean {
  return value.n === 1 && value.d === 1;
}

function fitsKind(kind: EightyNumberKind, equation: Equation): boolean {
  const values = [equation.a, equation.b, equation.c];
  if (values.some((value) => value.n <= 0 || isOne(value))) return false;
  if (kind === "integer") {
    return values.every((value) => value.d === 1);
  }
  if (kind === "decimal") {
    const operandPlaces = [decimalPlaces(equation.a), decimalPlaces(equation.b)];
    return (
      operandPlaces.every((places) => places !== null && places <= 2) &&
      decimalPlaces(equation.c) !== null &&
      values.some((value) => value.d !== 1)
    );
  }
  return equation.a.d !== 1 || equation.b.d !== 1;
}

function drawEquation(
  kind: EightyNumberKind,
  operation: EightyOperation,
  shape: EightyQuestionShape,
  rng: RandomSource,
): Equation | null {
  if (shape === "missing-operand" && operation === "multiplication") {
    // "66 × ? = 138.6" is a division for the player, so it is sized like one.
    const pair = OPERAND_GENERATORS[skillId(kind, "division")](rng);
    if (pair === null) return null;
    const [dividend, divisor] = pair;
    const quotient = applyOperation("division", dividend, divisor);
    const [a, b] = eitherOrder(rng, divisor, quotient);
    return { a, b, c: dividend };
  }
  const pair = OPERAND_GENERATORS[skillId(kind, operation)](rng);
  if (pair === null) return null;
  return { a: pair[0], b: pair[1], c: applyOperation(operation, pair[0], pair[1]) };
}

/* ------------------------------------------------------------------------
 * Distractors
 * ---------------------------------------------------------------------- */

interface DigitSlips {
  /** Wrong values on the answer's digit scale. */
  readonly values: number[];
  /** The one built to share the answer's last digit; null for a single-digit answer. */
  readonly sameLastDigit: number | null;
}

/**
 * Three wrong values near `target`, `below` of them smaller where there is
 * room: a digit off by one or two in some column, which covers dropped
 * carries and borrows. Slips may build on an earlier wrong value.
 *
 * A single-digit answer just gets its neighbours: its last digit is the whole
 * answer, so there is nothing to hide by repeating it.
 */
function drawDigitSlips(
  target: number,
  places: number,
  below: number,
  rng: RandomSource,
): DigitSlips {
  const singleDigit = target < 10;
  const steps = singleDigit
    ? [
        { size: 1, weight: 3 },
        { size: 2, weight: 1.5 },
        { size: 3, weight: 0.5 },
      ]
    : [
        { size: 1, weight: target < 30 ? 2.5 : 1.2 },
        { size: 2, weight: target < 30 ? 1 : 0.4 },
        { size: 10, weight: 3 },
        { size: 20, weight: 0.6 },
      ];
  if (target >= 250) steps.push({ size: 100, weight: 2 });
  if (target >= 2500) steps.push({ size: 1000, weight: 0.8 });
  if (target >= 25000) steps.push({ size: 10000, weight: 0.5 });
  const sameLastDigitSteps = steps.filter((step) => step.size % 10 === 0);

  // Chained slips may not drift further than this from the answer.
  const reach = Math.max(10, Math.floor(target * 0.4));

  const lower: number[] = [];
  const upper: number[] = [];
  const taken = new Set([target]);

  const add = (side: -1 | 1, choices: typeof steps): boolean => {
    const pool = side < 0 ? lower : upper;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const base = choices === steps ? pick(rng, [target, ...pool]) : target;
      const value = base + side * pickWeighted(rng, choices).size;
      // A trailing zero would be dropped on display and change the look.
      if (
        value >= 1 &&
        Math.abs(value - target) <= reach &&
        !taken.has(value) &&
        (places === 0 || value % 10 !== 0)
      ) {
        pool.push(value);
        taken.add(value);
        return true;
      }
    }
    return false;
  };
  const addAbove = (choices: typeof steps): void => {
    if (add(1, choices)) return;
    let value = target + 10;
    while (taken.has(value)) value += 10;
    upper.push(value);
    taken.add(value);
  };

  let needLower = below;
  let needUpper = 3 - below;

  let sameLastDigit: number | null = null;
  if (!singleDigit) {
    const lowerFirst = needLower > 0 && (needUpper === 0 || chance(rng, 0.5));
    if (lowerFirst && add(-1, sameLastDigitSteps)) {
      needLower -= 1;
    } else {
      addAbove(sameLastDigitSteps);
      if (needUpper > 0) needUpper -= 1;
      else needLower -= 1;
    }
    sameLastDigit = lower[0] ?? upper[0];
  }

  while (needLower > 0) {
    if (add(-1, steps)) {
      needLower -= 1;
    } else {
      // A tiny answer has no room underneath; put the rest above.
      needUpper += needLower;
      needLower = 0;
    }
  }
  for (; needUpper > 0; needUpper -= 1) addAbove(steps);

  return { values: [...lower, ...upper], sameLastDigit };
}

const MAX_SLIP_REDRAWS = 8;

/**
 * Wrong options for an integer or decimal answer, with the answer's number of
 * decimal places.
 *
 * How many sit below the answer is drawn uniformly, so the answer's rank
 * among the four says nothing. For an answer of two or more digits, one wrong
 * option always shares its last digit, and where possible the four last
 * digits are all alike or split two and two, so working out the last digit
 * alone does not settle the question.
 */
function numericDistractors(answer: Rational, rng: RandomSource, allowShift: boolean): Rational[] {
  const places = decimalPlaces(answer);
  if (places === null) {
    throw new RangeError("Answer does not terminate within three decimal places.");
  }
  const scale = 10 ** places;
  const target = answer.n * (scale / answer.d);
  const below = randomInt(rng, 0, 3);

  // Lower is better: 0 when the last digits are all alike or split two and two.
  const lastDigitTell = (slips: DigitSlips): number => {
    if (slips.sameLastDigit === null) return 0;
    const digits = [target, ...slips.values].map((value) => value % 10);
    const distinct = new Set(digits).size;
    if (distinct > 2) return 2;
    return digits.filter((digit) => digit === digits[0]).length === 3 ? 1 : 0;
  };
  let slips = drawDigitSlips(target, places, below, rng);
  for (let redraw = 0; redraw < MAX_SLIP_REDRAWS && lastDigitTell(slips) > 0; redraw += 1) {
    const redrawn = drawDigitSlips(target, places, below, rng);
    if (lastDigitTell(redrawn) < lastDigitTell(slips)) slips = redrawn;
  }
  const { values, sameLastDigit } = slips;
  const distractors = values.map((value) => ratio(value, scale));

  if (allowShift && chance(rng, 0.2)) {
    // One misplaced decimal point, taken from any option so it does not point at the answer.
    const replaceable = values.flatMap((value, index) => (value === sameLastDigit ? [] : [index]));
    const victim = pick(rng, replaceable);
    const side = values[victim] < target ? -1 : 1;
    const others = [target, ...values.filter((_, index) => index !== victim)];
    const base = pick(rng, others);
    const shifted = side > 0 ? ratio(base * 10, scale) : ratio(base, scale * 10);
    if (
      decimalPlaces(shifted) !== null &&
      compare(shifted, answer) * side > 0 &&
      others.every((value) => compare(shifted, ratio(value, scale)) !== 0)
    ) {
      distractors[victim] = shifted;
    }
  }

  return distractors;
}

interface FractionCandidate {
  readonly value: Rational;
  readonly weight: number;
}

function takeWeighted(
  rng: RandomSource,
  pool: readonly FractionCandidate[],
  count: number,
): FractionCandidate[] {
  const remaining = [...pool];
  const taken: FractionCandidate[] = [];
  while (taken.length < count && remaining.length > 0) {
    const choice = pickWeighted(rng, remaining);
    remaining.splice(remaining.indexOf(choice), 1);
    taken.push(choice);
  }
  return taken;
}

const CHOICE_ATTEMPTS = 6;

/** How many of the three wrong fractions use a denominator other than the answer's. */
const OTHER_DENOMINATOR_COUNTS = [
  { count: 2, weight: 0.4 },
  { count: 1, weight: 0.4 },
  { count: 0, weight: 0.2 },
];

/**
 * Wrong options for a non-integer fraction answer: the classic slips for the
 * operation (adding tops and bottoms, numerators left unscaled, forgetting to
 * invert), plus near misses in the numerator or denominator. All are reduced
 * non-integers.
 *
 * At least one shares the answer's denominator, and a slip with another
 * denominator usually comes with a neighbour on that denominator, so the
 * denominators do not single out the answer. As with numeric answers, how
 * many sit below the answer is drawn uniformly.
 *
 * A unit fraction has nothing below it on its own denominator, so its wrong
 * options keep its numerator and move the denominator either way instead.
 */
function fractionDistractors(
  operation: EightyOperation,
  equation: Equation,
  answer: Rational,
  rng: RandomSource,
): Rational[] {
  const { a, b } = equation;
  const { n, d } = answer;
  const candidates = new Map<string, FractionCandidate>();
  const offer = (numerator: number, denominator: number, weight: number): void => {
    if (numerator <= 0 || denominator <= 0) return;
    const value = ratio(numerator, denominator);
    if (value.d === 1 || compare(value, answer) === 0) return;
    const key = formatFraction(value);
    const existing = candidates.get(key);
    if (existing === undefined || existing.weight < weight) {
      candidates.set(key, { value, weight });
    }
  };

  const common = lcm(a.d, b.d);
  const scaledA = a.n * (common / a.d);
  const scaledB = b.n * (common / b.d);
  if (operation === "addition") {
    offer(a.n + b.n, a.d + b.d, 4);
    offer(a.n + b.n, common, 4);
    offer(scaledA + b.n, common, 3);
    offer(a.n + scaledB, common, 3);
  } else if (operation === "subtraction") {
    offer(Math.abs(a.n - b.n), Math.abs(a.d - b.d), 4);
    offer(Math.abs(a.n - b.n), common, 4);
    offer(Math.abs(scaledA - b.n), common, 3);
    offer(Math.abs(a.n - scaledB), common, 3);
  } else if (operation === "multiplication") {
    offer(a.n * b.d, a.d * b.n, 4);
    offer(a.n * b.n, a.d + b.d, 3);
    offer(a.n + b.n, a.d * b.d, 3);
  } else {
    offer(a.n * b.n, a.d * b.d, 4);
    offer(a.d * b.n, a.n * b.d, 4);
  }

  for (let offset = 1; offset <= 20; offset += 1) {
    const weight = offset <= 2 ? 2 : 1 / (offset * offset);
    // Only numerators coprime to d, so these keep the answer's denominator.
    if (gcd(n + offset, d) === 1) offer(n + offset, d, weight);
    if (n > offset && gcd(n - offset, d) === 1) offer(n - offset, d, weight);
    if (offset <= 6) {
      offer(n, d + offset, weight * 0.75);
      if (d - offset >= 2) offer(n, d - offset, weight * 0.75);
    }
  }

  const all = [...candidates.values()];
  const sameDenominator = all.filter((candidate) => candidate.value.d === d);
  const otherDenominator = all.filter((candidate) => candidate.value.d !== d);
  const isLower = (candidate: FractionCandidate) => compare(candidate.value, answer) < 0;

  const neighbours = (value: Rational): FractionCandidate[] => {
    const result = otherDenominator.filter((candidate) => candidate.value.d === value.d);
    for (let offset = 1; offset <= 4; offset += 1) {
      for (const numerator of [value.n - offset, value.n + offset]) {
        if (numerator >= 1 && gcd(numerator, value.d) === 1) {
          result.push({ value: ratio(numerator, value.d), weight: 1 / offset });
        }
      }
    }
    return result;
  };

  const choose = (otherCount: number, below: number): Rational[] | null => {
    const chosen: FractionCandidate[] = [];
    let needLower = below;
    let needUpper = 3 - below;
    const take = (pool: readonly FractionCandidate[]): boolean => {
      const open = pool.filter(
        (candidate) =>
          (isLower(candidate) ? needLower : needUpper) > 0 &&
          chosen.every((other) => compare(other.value, candidate.value) !== 0),
      );
      if (open.length === 0) return false;
      const choice = pickWeighted(rng, open);
      chosen.push(choice);
      if (isLower(choice)) needLower -= 1;
      else needUpper -= 1;
      return true;
    };

    if (otherCount >= 1 && !take(otherDenominator)) return null;
    if (otherCount === 2 && !take(neighbours(chosen[0].value))) return null;
    while (chosen.length < 3) {
      if (!take(sameDenominator)) return null;
    }
    return chosen.map((candidate) => candidate.value);
  };

  const unitFractions = (below: number): Rational[] | null => {
    const smaller: FractionCandidate[] = [];
    const larger: FractionCandidate[] = [];
    for (let offset = 1; offset <= 8; offset += 1) {
      const weight = 1 / offset;
      smaller.push({ value: ratio(1, d + offset), weight });
      if (d - offset >= 2) larger.push({ value: ratio(1, d - offset), weight });
    }
    const chosen = [...takeWeighted(rng, smaller, below), ...takeWeighted(rng, larger, 3 - below)];
    // A small denominator runs out of larger unit fractions; top up on the answer's own.
    const spare = sameDenominator.filter((candidate) => !isLower(candidate));
    chosen.push(...takeWeighted(rng, spare, 3 - chosen.length));
    return chosen.length === 3 ? chosen.map((candidate) => candidate.value) : null;
  };

  const preferredBelow = randomInt(rng, 0, 3);
  if (n === 1) {
    const chosen = unitFractions(preferredBelow);
    if (chosen !== null) return chosen;
  }

  const preferredCount = pickWeighted(rng, OTHER_DENOMINATOR_COUNTS).count;
  const counts = [preferredCount, ...[2, 1, 0].filter((count) => count !== preferredCount)];
  // Fall back to the nearest workable rank when the answer leaves no room below it.
  const belows = [0, 1, 2, 3].sort(
    (left, right) => Math.abs(left - preferredBelow) - Math.abs(right - preferredBelow),
  );
  for (const below of belows) {
    for (const count of counts) {
      for (let attempt = 0; attempt < CHOICE_ATTEMPTS; attempt += 1) {
        const chosen = choose(count, below);
        if (chosen !== null) return chosen;
      }
    }
  }
  return [];
}

/* ------------------------------------------------------------------------
 * Quiz generation
 * ---------------------------------------------------------------------- */

/** Questions per operation within each kind: 36 integer, 28 decimal, 16 fraction. */
const QUESTIONS_PER_OPERATION: Readonly<Record<EightyNumberKind, number>> = {
  integer: 9,
  decimal: 7,
  fraction: 4,
};

const MIN_MISSING_OPERAND = 12;
const MAX_MISSING_OPERAND = 16;

interface Slot {
  readonly kind: EightyNumberKind;
  readonly operation: EightyOperation;
  readonly shape: EightyQuestionShape;
}

function planSlots(rng: RandomSource): Slot[] {
  const skills = EIGHTY_SKILLS.flatMap((skill) => {
    const parts = skillParts(skill);
    return Array.from({ length: QUESTIONS_PER_OPERATION[parts.kind] }, () => parts);
  });
  // Fractions are always asked directly; a missing fraction operand takes too long.
  const eligible = skills.flatMap((parts, index) => (parts.kind === "fraction" ? [] : [index]));
  const missing = new Set(
    shuffled(rng, eligible).slice(0, randomInt(rng, MIN_MISSING_OPERAND, MAX_MISSING_OPERAND)),
  );
  return shuffled(
    rng,
    skills.map((parts, index): Slot => ({
      ...parts,
      shape: missing.has(index) ? "missing-operand" : "direct",
    })),
  );
}

type QuestionBody = Pick<EightyQuestion, "prompt" | "options" | "correctIndex">;

const MAX_DRAWS_PER_QUESTION = 2000;

function draftQuestion(slot: Slot, rng: RandomSource, usedPrompts: Set<string>): QuestionBody {
  const { kind, operation, shape } = slot;
  const symbol = OPERATION_SYMBOLS[operation];

  for (let draw = 0; draw < MAX_DRAWS_PER_QUESTION; draw += 1) {
    const equation = drawEquation(kind, operation, shape, rng);
    if (equation === null || !fitsKind(kind, equation)) continue;

    const hidden = shape === "direct" ? null : pick(rng, ["a", "b"] as const);
    const answer = hidden === null ? equation.c : equation[hidden];
    const left = hidden === "a" ? "?" : formatValue(kind, equation.a);
    const right = hidden === "b" ? "?" : formatValue(kind, equation.b);
    const prompt =
      hidden === null
        ? `${left} ${symbol} ${right}`
        : `${left} ${symbol} ${right} = ${formatValue(kind, equation.c)}`;
    if (usedPrompts.has(prompt)) continue;

    const distractors =
      kind === "fraction" && answer.d !== 1
        ? fractionDistractors(operation, equation, answer, rng)
        : numericDistractors(answer, rng, kind === "decimal");
    const answerText = formatValue(kind, answer);
    const distractorTexts = distractors.map((value) => formatValue(kind, value));
    if (new Set([answerText, ...distractorTexts]).size !== EIGHTY_OPTION_COUNT) continue;

    usedPrompts.add(prompt);
    if (hidden === null && (operation === "addition" || operation === "multiplication")) {
      // The same sum the other way round counts as a repeat.
      usedPrompts.add(`${right} ${symbol} ${left}`);
    }

    const correctIndex = randomInt(rng, 0, EIGHTY_OPTION_COUNT - 1);
    const options = shuffled(rng, distractorTexts);
    options.splice(correctIndex, 0, answerText);
    return { prompt, options, correctIndex };
  }

  throw new Error(`Could not generate a ${skillId(kind, operation)} question.`);
}

/** Builds a full quiz: 80 questions, every skill at least twice, kinds interleaved. */
export function generateQuiz(
  options: { rng?: RandomSource; now?: () => number } = {},
): EightyQuestion[] {
  const rng = options.rng ?? Math.random;
  const now = options.now ?? Date.now;
  const quizId = createId("eighty-q", now(), rng);
  const usedPrompts = new Set<string>();

  return planSlots(rng).map((slot, index) => ({
    id: `${quizId}-${String(index + 1).padStart(2, "0")}`,
    index,
    operation: slot.operation,
    kind: slot.kind,
    skill: skillId(slot.kind, slot.operation),
    shape: slot.shape,
    ...draftQuestion(slot, rng, usedPrompts),
  }));
}

/* ------------------------------------------------------------------------
 * Answers, totals, attempts
 * ---------------------------------------------------------------------- */

function elapsedBetween(fromMs: number, toMs: number): number {
  const elapsed = Math.round(toMs - fromMs);
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
}

function isOptionIndex(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < EIGHTY_OPTION_COUNT;
}

/** Records one answer; a null `selectedIndex` is a skip. */
export function createAnswer(
  question: EightyQuestion,
  selectedIndex: number | null,
  timing: { attemptStartedAtMs: number; questionStartedAtMs: number; answeredAtMs: number },
): EightyAnswer {
  if (
    selectedIndex !== null &&
    (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= question.options.length)
  ) {
    throw new RangeError(`Selected option ${selectedIndex} is not one of the question's options.`);
  }

  let status: EightyAnswerStatus = "skipped";
  if (selectedIndex !== null) {
    status = selectedIndex === question.correctIndex ? "correct" : "incorrect";
  }
  return {
    question,
    selectedIndex,
    status,
    responseTimeMs: elapsedBetween(timing.questionStartedAtMs, timing.answeredAtMs),
    answeredAtMs: elapsedBetween(timing.attemptStartedAtMs, timing.answeredAtMs),
  };
}

function unreachedAnswer(question: EightyQuestion): EightyAnswer {
  return {
    question,
    selectedIndex: null,
    status: "unreached",
    responseTimeMs: null,
    answeredAtMs: null,
  };
}

export function summarizeAnswers(
  answers: readonly EightyAnswer[],
  settings: EightyScoring,
): EightyTotals {
  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;
  let unreachedCount = 0;
  let responseTimeTotal = 0;
  let timedCount = 0;

  for (const answer of answers) {
    if (answer.status === "correct") correctCount += 1;
    else if (answer.status === "incorrect") incorrectCount += 1;
    else if (answer.status === "skipped") skippedCount += 1;
    else unreachedCount += 1;

    const answered = answer.status === "correct" || answer.status === "incorrect";
    if (answered && answer.responseTimeMs !== null) {
      responseTimeTotal += answer.responseTimeMs;
      timedCount += 1;
    }
  }

  const answeredCount = correctCount + incorrectCount;
  return {
    correctCount,
    incorrectCount,
    skippedCount,
    unreachedCount,
    answeredCount,
    score:
      correctCount -
      incorrectCount * settings.wrongPenalty -
      (skippedCount + unreachedCount) * (settings.unansweredPenalty ?? 0),
    accuracy: answeredCount === 0 ? 0 : (correctCount / answeredCount) * 100,
    averageResponseTimeMs: timedCount === 0 ? null : responseTimeTotal / timedCount,
  };
}

/**
 * Turns a finished quiz into the stored attempt. `answers` are the ones given
 * so far, in question order; every later question is recorded as unreached.
 */
export function finalizeAttempt(
  questions: readonly EightyQuestion[],
  answers: readonly EightyAnswer[],
  options: {
    settings: EightySettings;
    startedAtMs: number;
    endedAtMs: number;
    id?: string;
    rng?: RandomSource;
  },
): EightyAttempt {
  if (answers.length > questions.length) {
    throw new RangeError("There are more answers than questions.");
  }
  answers.forEach((answer, index) => {
    if (answer.question.id !== questions[index].id) {
      throw new RangeError(`Answer ${index + 1} does not belong to question ${index + 1}.`);
    }
    if (answer.status === "unreached") {
      throw new RangeError(`Answer ${index + 1} is unreached; pass only the answers given.`);
    }
  });
  if (!Number.isFinite(options.startedAtMs) || !Number.isFinite(options.endedAtMs)) {
    throw new RangeError("Attempt start and end times must be finite.");
  }

  const startedAtMs = Math.round(options.startedAtMs);
  const elapsedMs = Math.min(
    EIGHTY_DURATION_MS,
    elapsedBetween(startedAtMs, options.endedAtMs),
  );
  const endedAtMs = startedAtMs + elapsedMs;
  const settings: EightyScoring = {
    wrongPenalty: options.settings.wrongPenalty,
    allowSkip: options.settings.allowSkip,
    unansweredPenalty: EIGHTY_UNANSWERED_PENALTY,
  };
  const allAnswers = questions.map((question, index) => answers[index] ?? unreachedAnswer(question));

  return {
    version: 1,
    id: options.id ?? createId("eighty", endedAtMs, options.rng ?? Math.random),
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    elapsedMs,
    endReason: answers.length === questions.length ? "completed" : "time-up",
    settings,
    ...summarizeAnswers(allAnswers, settings),
    answers: allAnswers,
  };
}

/* ------------------------------------------------------------------------
 * Validation of stored or submitted attempts
 * ---------------------------------------------------------------------- */

const MAX_ID_LENGTH = 100;
const MAX_TEXT_LENGTH = 64;
/** Far beyond any real answer time; only keeps absurd numbers out of storage. */
const MAX_ANSWER_TIME_MS = 24 * 60 * 60 * 1000;
const PROMPT_PATTERN = /^[0-9./?=+−×÷ ]+$/;
const OPTION_PATTERN = /^[0-9./]+$/;
const FLOAT_TOLERANCE = 1e-6;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBoundedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function isCount(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= EIGHTY_QUESTION_COUNT;
}

function isDuration(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
}

/** Accepts only the exact form Date#toISOString produces. */
function parseIsoDate(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 30) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) return null;
  return time;
}

function nearlyEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= FLOAT_TOLERANCE * Math.max(1, Math.abs(left), Math.abs(right));
}

function isScoring(value: unknown): value is EightyScoring {
  return (
    isRecord(value) &&
    (value.wrongPenalty === 1 || value.wrongPenalty === 2) &&
    typeof value.allowSkip === "boolean" &&
    // Missing on attempts saved before unanswered questions cost points.
    (value.unansweredPenalty === undefined || value.unansweredPenalty === EIGHTY_UNANSWERED_PENALTY)
  );
}

function isQuestion(value: unknown, index: number): value is EightyQuestion {
  if (!isRecord(value)) return false;
  const { id, operation, kind, shape, prompt, options } = value;
  if (!isBoundedString(id, MAX_ID_LENGTH) || value.index !== index) return false;
  if (!EIGHTY_OPERATIONS.includes(operation as EightyOperation)) return false;
  if (!EIGHTY_NUMBER_KINDS.includes(kind as EightyNumberKind)) return false;
  if (value.skill !== skillId(kind as EightyNumberKind, operation as EightyOperation)) return false;
  if (shape !== "direct" && shape !== "missing-operand") return false;
  if (!isBoundedString(prompt, MAX_TEXT_LENGTH) || !PROMPT_PATTERN.test(prompt)) return false;
  if (!Array.isArray(options) || options.length !== EIGHTY_OPTION_COUNT) return false;
  if (!options.every((option) => isBoundedString(option, MAX_TEXT_LENGTH) && OPTION_PATTERN.test(option))) {
    return false;
  }
  if (new Set(options).size !== options.length) return false;
  return isOptionIndex(value.correctIndex);
}

function isAnswer(value: unknown, index: number): value is EightyAnswer {
  if (!isRecord(value) || !isQuestion(value.question, index)) return false;
  const { question, selectedIndex, status, responseTimeMs, answeredAtMs } = value;

  if (status === "correct") {
    if (selectedIndex !== question.correctIndex) return false;
  } else if (status === "incorrect") {
    if (!isOptionIndex(selectedIndex) || selectedIndex === question.correctIndex) return false;
  } else if (status === "skipped" || status === "unreached") {
    if (selectedIndex !== null) return false;
  } else {
    return false;
  }

  if (status === "unreached") {
    return responseTimeMs === null && answeredAtMs === null;
  }
  return isDuration(responseTimeMs, MAX_ANSWER_TIME_MS) && isDuration(answeredAtMs, MAX_ANSWER_TIME_MS);
}

/** Strict check of untrusted data. Unknown extra properties are ignored. */
export function isEightyAttempt(value: unknown): value is EightyAttempt {
  if (!isRecord(value)) return false;
  if (value.version !== 1 || !isBoundedString(value.id, MAX_ID_LENGTH)) return false;
  if (value.endReason !== "time-up" && value.endReason !== "completed") return false;
  if (!isScoring(value.settings)) return false;

  const startedAtMs = parseIsoDate(value.startedAt);
  const endedAtMs = parseIsoDate(value.endedAt);
  if (startedAtMs === null || endedAtMs === null) return false;
  if (!isDuration(value.elapsedMs, EIGHTY_DURATION_MS)) return false;
  if (Math.abs(endedAtMs - startedAtMs - value.elapsedMs) > 1) return false;

  const answers = value.answers;
  if (!Array.isArray(answers) || answers.length !== EIGHTY_QUESTION_COUNT) return false;
  if (!answers.every((answer, index) => isAnswer(answer, index))) return false;
  const typedAnswers = answers as EightyAnswer[];
  if (new Set(typedAnswers.map((answer) => answer.question.id)).size !== typedAnswers.length) {
    return false;
  }
  const firstUnreached = typedAnswers.findIndex((answer) => answer.status === "unreached");
  if (
    firstUnreached !== -1 &&
    typedAnswers.slice(firstUnreached).some((answer) => answer.status !== "unreached")
  ) {
    return false;
  }
  if ((value.endReason === "completed") !== (firstUnreached === -1)) return false;

  if (
    !isCount(value.correctCount) ||
    !isCount(value.incorrectCount) ||
    !isCount(value.skippedCount) ||
    !isCount(value.unreachedCount) ||
    !isCount(value.answeredCount) ||
    !Number.isInteger(value.score) ||
    typeof value.accuracy !== "number" ||
    !Number.isFinite(value.accuracy)
  ) {
    return false;
  }
  const totals = summarizeAnswers(typedAnswers, value.settings);
  const average = value.averageResponseTimeMs;
  const averageMatches =
    totals.averageResponseTimeMs === null
      ? average === null
      : typeof average === "number" &&
        Number.isFinite(average) &&
        nearlyEqual(average, totals.averageResponseTimeMs);
  return (
    value.correctCount === totals.correctCount &&
    value.incorrectCount === totals.incorrectCount &&
    value.skippedCount === totals.skippedCount &&
    value.unreachedCount === totals.unreachedCount &&
    value.answeredCount === totals.answeredCount &&
    value.score === totals.score &&
    nearlyEqual(value.accuracy, totals.accuracy) &&
    averageMatches
  );
}

/** Keeps the valid attempts, one per id, newest first. */
export function normalizeAttempts(values: readonly unknown[]): EightyAttempt[] {
  if (!Array.isArray(values)) return [];
  const byId = new Map<string, EightyAttempt>();
  for (const value of values) {
    if (isEightyAttempt(value) && !byId.has(value.id)) {
      byId.set(value.id, value);
    }
  }
  return [...byId.values()].sort(
    (left, right) =>
      Date.parse(right.endedAt) - Date.parse(left.endedAt) || left.id.localeCompare(right.id),
  );
}
