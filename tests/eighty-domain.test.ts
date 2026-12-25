import assert from "node:assert/strict";
import test from "node:test";

import {
  createAnswer,
  finalizeAttempt,
  generateQuiz,
  isEightyAttempt,
  normalizeAttempts,
  summarizeAnswers,
  type RandomSource,
} from "../app/eighty/domain.ts";
import { EIGHTY_SKILLS, skillId } from "../app/eighty/labels.ts";
import {
  DEFAULT_EIGHTY_SETTINGS,
  EIGHTY_DURATION_MS,
  EIGHTY_NUMBER_KINDS,
  EIGHTY_OPERATIONS,
  EIGHTY_OPTION_COUNT,
  EIGHTY_QUESTION_COUNT,
  type EightyAnswer,
  type EightyAttempt,
  type EightyQuestion,
  type EightySettings,
} from "../app/eighty/types.ts";

function mulberry32(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const QUIZ_TIME_MS = Date.UTC(2026, 0, 15, 9, 30);
const SEED_COUNT = 250;

function quizFor(seed: number): EightyQuestion[] {
  return generateQuiz({ rng: mulberry32(seed), now: () => QUIZ_TIME_MS });
}

const QUIZZES = Array.from({ length: SEED_COUNT }, (_, index) => quizFor(index + 1));
const ALL_QUESTIONS = QUIZZES.flat();

/* A separate exact evaluator, so the keyed answers are checked without the generator's own maths. */

interface Fraction {
  readonly n: number;
  readonly d: number;
}

function parseNumber(text: string): Fraction {
  const fraction = /^(\d+)\/(\d+)$/.exec(text);
  if (fraction !== null) {
    return { n: Number(fraction[1]), d: Number(fraction[2]) };
  }
  const plain = /^(\d+)(?:\.(\d+))?$/.exec(text);
  assert.ok(plain !== null, `"${text}" is not a number`);
  const decimals = plain[2] ?? "";
  return { n: Number(plain[1] + decimals), d: 10 ** decimals.length };
}

function evaluate(left: Fraction, symbol: string, right: Fraction): Fraction {
  switch (symbol) {
    case "+":
      return { n: left.n * right.d + right.n * left.d, d: left.d * right.d };
    case "−":
      return { n: left.n * right.d - right.n * left.d, d: left.d * right.d };
    case "×":
      return { n: left.n * right.n, d: left.d * right.d };
    case "÷":
      return { n: left.n * right.d, d: left.d * right.n };
    default:
      throw new Error(`Unknown operator "${symbol}"`);
  }
}

function sameValue(left: Fraction, right: Fraction): boolean {
  return left.n * right.d === right.n * left.d;
}

function order(left: Fraction, right: Fraction): number {
  return left.n * right.d - right.n * left.d;
}

function greatestCommonDivisor(left: number, right: number): number {
  return right === 0 ? left : greatestCommonDivisor(right, left % right);
}

/** Whether putting `option` in for the answer makes the question's equation true. */
function satisfies(question: EightyQuestion, option: string): boolean {
  const tokens = question.prompt.split(" ");
  const value = parseNumber(option);
  if (tokens.length === 3) {
    const [left, symbol, right] = tokens;
    return sameValue(evaluate(parseNumber(left), symbol, parseNumber(right)), value);
  }
  assert.equal(tokens.length, 5, `unexpected prompt "${question.prompt}"`);
  const [left, symbol, right, equals, result] = tokens;
  assert.equal(equals, "=");
  assert.equal([left, right].filter((token) => token === "?").length, 1);
  const filledLeft = left === "?" ? value : parseNumber(left);
  const filledRight = right === "?" ? value : parseNumber(right);
  return sameValue(evaluate(filledLeft, symbol, filledRight), parseNumber(result));
}

function promptNumbers(question: EightyQuestion): string[] {
  return question.prompt.split(" ").filter((token) => /^\d/.test(token));
}

function share(count: number, total: number): number {
  return count / total;
}

const SYMBOLS = { addition: "+", subtraction: "−", multiplication: "×", division: "÷" } as const;
const INTEGER_TEXT = /^[1-9]\d*$/;
const DECIMAL_TEXT = /^(?:0|[1-9]\d*)(?:\.\d{0,2}[1-9])?$/;
const FRACTION_TEXT = /^[1-9]\d*\/[1-9]\d*$/;

test("a quiz has 80 well-formed questions with unique ids and prompts", () => {
  for (const quiz of QUIZZES) {
    assert.equal(quiz.length, EIGHTY_QUESTION_COUNT);
    assert.equal(new Set(quiz.map((question) => question.id)).size, EIGHTY_QUESTION_COUNT);
    assert.equal(new Set(quiz.map((question) => question.prompt)).size, EIGHTY_QUESTION_COUNT);

    quiz.forEach((question, index) => {
      assert.equal(question.index, index);
      assert.ok(question.id.length <= 100);
      assert.ok(EIGHTY_OPERATIONS.includes(question.operation));
      assert.ok(EIGHTY_NUMBER_KINDS.includes(question.kind));
      assert.equal(question.skill, skillId(question.kind, question.operation));
      assert.equal(question.options.length, EIGHTY_OPTION_COUNT);
      assert.equal(new Set(question.options).size, EIGHTY_OPTION_COUNT, question.prompt);
      assert.ok(Number.isInteger(question.correctIndex));
      assert.ok(question.correctIndex >= 0 && question.correctIndex < EIGHTY_OPTION_COUNT);
      assert.ok(question.prompt.length <= 64);
    });
  }
});

test("prompts follow the fixed format for their shape and operation", () => {
  for (const question of ALL_QUESTIONS) {
    const tokens = question.prompt.split(" ");
    assert.equal(tokens[1], SYMBOLS[question.operation], question.prompt);
    assert.doesNotMatch(question.prompt, /[,-]/);
    if (question.shape === "direct") {
      assert.equal(tokens.length, 3, question.prompt);
      assert.ok(!question.prompt.includes("?") && !question.prompt.includes("="));
    } else {
      assert.equal(tokens.length, 5, question.prompt);
      assert.equal(tokens[3], "=");
      assert.equal(tokens.filter((token) => token === "?").length, 1);
      assert.ok(tokens[0] === "?" || tokens[2] === "?");
    }
  }
});

test("the keyed option is the only one that satisfies the equation", () => {
  for (const question of ALL_QUESTIONS) {
    const matching = question.options.flatMap((option, index) =>
      satisfies(question, option) ? [index] : [],
    );
    assert.deepEqual(
      matching,
      [question.correctIndex],
      `${question.prompt} with options ${question.options.join(", ")}`,
    );
  }
});

test("no two options of a question are equal in value", () => {
  for (const question of ALL_QUESTIONS) {
    const values = question.options.map(parseNumber);
    for (let first = 0; first < values.length; first += 1) {
      for (let second = first + 1; second < values.length; second += 1) {
        assert.ok(!sameValue(values[first], values[second]), question.options.join(", "));
      }
    }
  }
});

test("every number shown is positive and written in its kind's format", () => {
  for (const question of ALL_QUESTIONS) {
    const context = `${question.kind}: ${question.prompt} → ${question.options.join(", ")}`;
    const numbers = promptNumbers(question);
    const answer = question.options[question.correctIndex];

    for (const text of [...numbers, ...question.options]) {
      const value = parseNumber(text);
      assert.ok(value.n > 0 && value.d > 0, context);
    }

    if (question.kind === "integer") {
      for (const text of [...numbers, ...question.options]) assert.match(text, INTEGER_TEXT, context);
    } else if (question.kind === "decimal") {
      for (const text of [...numbers, ...question.options]) assert.match(text, DECIMAL_TEXT, context);
      assert.ok([...numbers, answer].some((text) => text.includes(".")), context);
      for (const text of numbers.slice(0, question.shape === "direct" ? 2 : 0)) {
        assert.ok((text.split(".")[1] ?? "").length <= 2, context);
      }
    } else {
      assert.equal(question.shape, "direct");
      assert.ok(numbers.some((text) => text.includes("/")), context);
      for (const text of [...numbers, ...question.options]) {
        if (!text.includes("/")) {
          assert.match(text, INTEGER_TEXT, context);
          continue;
        }
        assert.match(text, FRACTION_TEXT, context);
        const { n, d } = parseNumber(text);
        assert.ok(d > 1 && greatestCommonDivisor(n, d) === 1, `${text} is not reduced (${context})`);
      }
      for (const text of numbers.filter((number) => number.includes("/"))) {
        assert.ok(parseNumber(text).d <= 12, context);
      }
      // A fraction answer sits among fractions, a whole answer among whole numbers.
      const answerIsFraction = answer.includes("/");
      assert.ok(
        question.options.every((option) => option.includes("/") === answerIsFraction),
        context,
      );
    }
  }
});

test("decimal options keep the answer's number of places, bar one misplaced point", () => {
  const placesOf = (text: string) => (text.split(".")[1] ?? "").length;
  let shifted = 0;
  const decimals = ALL_QUESTIONS.filter((question) => question.kind === "decimal");
  for (const question of decimals) {
    const answerPlaces = placesOf(question.options[question.correctIndex]);
    const different = question.options.filter((option) => placesOf(option) !== answerPlaces);
    assert.ok(different.length <= 1, `${question.prompt} → ${question.options.join(", ")}`);
    shifted += different.length;
  }
  assert.ok(share(shifted, decimals.length) < 0.3);
});

test("questions stay quick to do and avoid trivial operands", () => {
  for (const question of ALL_QUESTIONS) {
    const numbers = promptNumbers(question);
    const answer = question.options[question.correctIndex];
    for (const text of [...numbers, answer]) {
      assert.notEqual(text, "1", question.prompt);
      assert.notEqual(text, "0", question.prompt);
    }

    const tokens = question.prompt.split(" ");
    if (question.operation === "subtraction" || question.operation === "division") {
      assert.notEqual(tokens[0], tokens[2], question.prompt);
    }
    if (question.kind === "integer") {
      for (const text of numbers) assert.ok(Number(text) <= 9999, question.prompt);
      if (question.shape === "direct") {
        const operands = [Number(tokens[0]), Number(tokens[2])];
        assert.ok(operands.every((operand) => operand >= 2 && operand <= 1000), question.prompt);
        if (question.operation === "multiplication") {
          assert.ok(Math.min(...operands) < 100, question.prompt);
        }
      }
    }
  }
});

test("the mix of kinds, operations and shapes stays within bounds", () => {
  for (const quiz of QUIZZES) {
    const count = (predicate: (question: EightyQuestion) => boolean) =>
      quiz.filter(predicate).length;

    const integerShare = share(count((question) => question.kind === "integer"), quiz.length);
    const decimalShare = share(count((question) => question.kind === "decimal"), quiz.length);
    const fractionShare = share(count((question) => question.kind === "fraction"), quiz.length);
    assert.ok(integerShare >= 0.38 && integerShare <= 0.52, `integer share ${integerShare}`);
    assert.ok(decimalShare >= 0.28 && decimalShare <= 0.42, `decimal share ${decimalShare}`);
    assert.ok(fractionShare >= 0.15 && fractionShare <= 0.25, `fraction share ${fractionShare}`);

    for (const operation of EIGHTY_OPERATIONS) {
      const operationShare = share(count((question) => question.operation === operation), quiz.length);
      assert.ok(operationShare >= 0.2 && operationShare <= 0.3, `${operation} share ${operationShare}`);
    }

    const missingShare = share(count((question) => question.shape === "missing-operand"), quiz.length);
    assert.ok(missingShare >= 0.15 && missingShare <= 0.2, `missing-operand share ${missingShare}`);

    for (const skill of EIGHTY_SKILLS) {
      assert.ok(count((question) => question.skill === skill) >= 2, `${skill} appears under twice`);
    }
  }
});

test("kinds are interleaved rather than grouped", () => {
  let longestRun = 0;
  for (const quiz of QUIZZES) {
    let run = 1;
    for (let index = 1; index < quiz.length; index += 1) {
      run = quiz[index].kind === quiz[index - 1].kind ? run + 1 : 1;
      longestRun = Math.max(longestRun, run);
    }
    const firstHalfFractions = quiz.slice(0, 40).filter((question) => question.kind === "fraction");
    assert.ok(firstHalfFractions.length >= 2 && firstHalfFractions.length <= 14);
  }
  assert.ok(longestRun <= 14, `longest run of one kind was ${longestRun}`);
});

test("the position and rank of the correct option give nothing away", () => {
  const total = ALL_QUESTIONS.length;
  const positions = Array.from({ length: EIGHTY_OPTION_COUNT }, () => 0);
  const ranks = Array.from({ length: EIGHTY_OPTION_COUNT }, () => 0);
  let loneLastDigit = 0;

  for (const question of ALL_QUESTIONS) {
    positions[question.correctIndex] += 1;

    const answer = question.options[question.correctIndex];
    const answerValue = parseNumber(answer);
    const smaller = question.options.filter(
      (option) => order(parseNumber(option), answerValue) < 0,
    ).length;
    ranks[smaller] += 1;

    // Working out only the last digit (or only the denominator) must not settle it.
    // A single-digit answer is exempt: its last digit is the whole answer. So is a
    // unit fraction, whose wrong options are unit fractions on other denominators.
    const singleDigit = /^(?:0\.0*)?[1-9]$/.test(answer);
    const unitFraction = answer.startsWith("1/");
    const sharesLastDigit = question.options.filter((option) => option.at(-1) === answer.at(-1));
    const allUnitFractions = question.options.every((option) => option.startsWith("1/"));
    if (!singleDigit && !(unitFraction && allUnitFractions) && sharesLastDigit.length < 2) {
      loneLastDigit += 1;
    }
  }

  for (const position of positions) {
    assert.ok(Math.abs(share(position, total) - 0.25) < 0.02, `positions ${positions.join(", ")}`);
  }
  // Rank 0 is the smallest option, rank 3 the largest.
  for (const rank of ranks) {
    assert.ok(Math.abs(share(rank, total) - 0.25) < 0.02, `ranks ${ranks.join(", ")}`);
  }
  assert.equal(loneLastDigit, 0, "the answer was the only option with its last digit");
});

test("generation is deterministic for a fixed seed and varies across seeds", () => {
  assert.deepEqual(quizFor(42), quizFor(42));
  assert.notDeepEqual(
    quizFor(42).map((question) => question.prompt),
    quizFor(43).map((question) => question.prompt),
  );
  assert.equal(generateQuiz().length, EIGHTY_QUESTION_COUNT);
  assert.throws(() => generateQuiz({ rng: () => 1 }), RangeError);
});

test("a stuck random source fails instead of hanging", () => {
  for (const value of [0, 0.5, 0.999999]) {
    assert.throws(() => generateQuiz({ rng: () => value }), Error);
  }
});

/* Answers, scoring, attempts */

const STARTED_AT_MS = Date.UTC(2026, 1, 3, 18, 0, 0);

function wrongIndex(question: EightyQuestion): number {
  return (question.correctIndex + 1) % question.options.length;
}

/** Answers the first `plan.length` questions, 4 s each: c = correct, w = wrong, s = skip. */
function answersFor(questions: readonly EightyQuestion[], plan: string): EightyAnswer[] {
  return [...plan].map((step, position) => {
    const question = questions[position];
    const selectedIndex =
      step === "s" ? null : step === "c" ? question.correctIndex : wrongIndex(question);
    return createAnswer(question, selectedIndex, {
      attemptStartedAtMs: STARTED_AT_MS,
      questionStartedAtMs: STARTED_AT_MS + position * 4000,
      answeredAtMs: STARTED_AT_MS + (position + 1) * 4000,
    });
  });
}

function attemptFor(
  seed: number,
  plan: string,
  overrides: { id?: string; settings?: EightySettings; startedAtMs?: number; endedAtMs?: number } = {},
): EightyAttempt {
  const questions = quizFor(seed);
  const startedAtMs = overrides.startedAtMs ?? STARTED_AT_MS;
  return finalizeAttempt(questions, answersFor(questions, plan), {
    settings: overrides.settings ?? DEFAULT_EIGHTY_SETTINGS,
    startedAtMs,
    endedAtMs: overrides.endedAtMs ?? startedAtMs + EIGHTY_DURATION_MS,
    id: overrides.id,
    rng: mulberry32(seed + 5000),
  });
}

/** A deep copy that has been through JSON, open to tampering. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mutableCopy(attempt: EightyAttempt): any {
  return JSON.parse(JSON.stringify(attempt));
}

test("createAnswer scores a pick, records a skip, and measures both times", () => {
  const [question] = quizFor(1);
  const timing = {
    attemptStartedAtMs: 10_000,
    questionStartedAtMs: 25_000,
    answeredAtMs: 31_250,
  };

  const correct = createAnswer(question, question.correctIndex, timing);
  assert.equal(correct.status, "correct");
  assert.equal(correct.selectedIndex, question.correctIndex);
  assert.equal(correct.responseTimeMs, 6250);
  assert.equal(correct.answeredAtMs, 21_250);
  assert.equal(correct.question, question);

  const incorrect = createAnswer(question, wrongIndex(question), timing);
  assert.equal(incorrect.status, "incorrect");
  assert.equal(incorrect.selectedIndex, wrongIndex(question));

  const skipped = createAnswer(question, null, timing);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.selectedIndex, null);
  assert.equal(skipped.responseTimeMs, 6250);

  const backwards = createAnswer(question, question.correctIndex, {
    attemptStartedAtMs: 50_000,
    questionStartedAtMs: 60_000,
    answeredAtMs: 40_000,
  });
  assert.equal(backwards.responseTimeMs, 0);
  assert.equal(backwards.answeredAtMs, 0);

  for (const index of [-1, EIGHTY_OPTION_COUNT, 1.5, Number.NaN]) {
    assert.throws(() => createAnswer(question, index, timing), RangeError);
  }
});

test("summarizeAnswers applies the wrong-answer penalty and ignores unanswered times", () => {
  const questions = quizFor(2);
  const answers = answersFor(questions, "cccwwsc");

  const single = summarizeAnswers(answers, { wrongPenalty: 1, allowSkip: true });
  assert.deepEqual(single, {
    correctCount: 4,
    incorrectCount: 2,
    skippedCount: 1,
    unreachedCount: 0,
    answeredCount: 6,
    score: 2,
    accuracy: (4 / 6) * 100,
    averageResponseTimeMs: 4000,
  });

  const double = summarizeAnswers(answers, { wrongPenalty: 2, allowSkip: true });
  assert.equal(double.score, 0);
  assert.equal(double.accuracy, single.accuracy);

  const losing = answersFor(questions, "cwww");
  assert.equal(summarizeAnswers(losing, { wrongPenalty: 1, allowSkip: false }).score, -2);
  assert.equal(summarizeAnswers(losing, { wrongPenalty: 2, allowSkip: false }).score, -5);

  assert.deepEqual(summarizeAnswers([], DEFAULT_EIGHTY_SETTINGS), {
    correctCount: 0,
    incorrectCount: 0,
    skippedCount: 0,
    unreachedCount: 0,
    answeredCount: 0,
    score: 0,
    accuracy: 0,
    averageResponseTimeMs: null,
  });

  const onlySkips = summarizeAnswers(answersFor(questions, "ss"), DEFAULT_EIGHTY_SETTINGS);
  assert.equal(onlySkips.accuracy, 0);
  assert.equal(onlySkips.averageResponseTimeMs, null);

  const uneven = [
    createAnswer(questions[0], questions[0].correctIndex, {
      attemptStartedAtMs: 0,
      questionStartedAtMs: 0,
      answeredAtMs: 1000,
    }),
    createAnswer(questions[1], wrongIndex(questions[1]), {
      attemptStartedAtMs: 0,
      questionStartedAtMs: 1000,
      answeredAtMs: 3500,
    }),
    createAnswer(questions[2], null, {
      attemptStartedAtMs: 0,
      questionStartedAtMs: 3500,
      answeredAtMs: 60_000,
    }),
  ];
  assert.equal(summarizeAnswers(uneven, DEFAULT_EIGHTY_SETTINGS).averageResponseTimeMs, 1750);
});

test("summarizeAnswers takes a point per unanswered question only when scored that way", () => {
  const answers = answersFor(quizFor(2), "cccwwsc");
  const settings = { wrongPenalty: 2, allowSkip: true } as const;
  assert.equal(summarizeAnswers(answers, settings).score, 0);
  assert.equal(summarizeAnswers(answers, { ...settings, unansweredPenalty: 1 }).score, -1);
});

test("isEightyAttempt keeps attempts saved before unanswered questions cost points", () => {
  const legacy = mutableCopy(attemptFor(21, "ccwc"));
  delete legacy.settings.unansweredPenalty;
  assert.equal(isEightyAttempt(legacy), false);
  legacy.score = 2;
  assert.equal(isEightyAttempt(legacy), true);
});

test("finalizeAttempt pads unreached questions and reports a timed-out attempt", () => {
  const questions = quizFor(3);
  const answers = answersFor(questions, "ccwsc");
  const attempt = finalizeAttempt(questions, answers, {
    settings: { wrongPenalty: 2, allowSkip: true },
    startedAtMs: STARTED_AT_MS,
    endedAtMs: STARTED_AT_MS + EIGHTY_DURATION_MS,
    rng: mulberry32(9),
  });

  assert.equal(attempt.version, 1);
  assert.match(attempt.id, /^eighty-[0-9a-z]+-[0-9a-z]+$/);
  assert.equal(attempt.endReason, "time-up");
  assert.equal(attempt.startedAt, new Date(STARTED_AT_MS).toISOString());
  assert.equal(attempt.endedAt, new Date(STARTED_AT_MS + EIGHTY_DURATION_MS).toISOString());
  assert.equal(attempt.elapsedMs, EIGHTY_DURATION_MS);
  assert.deepEqual(attempt.settings, { wrongPenalty: 2, allowSkip: true, unansweredPenalty: 1 });

  assert.equal(attempt.answers.length, EIGHTY_QUESTION_COUNT);
  assert.deepEqual(attempt.answers.slice(0, 5), answers);
  attempt.answers.forEach((answer, index) => {
    assert.equal(answer.question, questions[index]);
    if (index < 5) return;
    assert.equal(answer.status, "unreached");
    assert.equal(answer.selectedIndex, null);
    assert.equal(answer.responseTimeMs, null);
    assert.equal(answer.answeredAtMs, null);
  });

  assert.equal(attempt.correctCount, 3);
  assert.equal(attempt.incorrectCount, 1);
  assert.equal(attempt.skippedCount, 1);
  assert.equal(attempt.unreachedCount, 75);
  assert.equal(attempt.answeredCount, 4);
  // 3 right − 1 wrong × 2 − (1 skipped + 75 unreached) × 1.
  assert.equal(attempt.score, -75);
  assert.equal(attempt.accuracy, 75);
  assert.equal(attempt.averageResponseTimeMs, 4000);
});

test("finalizeAttempt marks a full set of answers completed and keeps a given id", () => {
  const attempt = attemptFor(4, "c".repeat(79) + "w", {
    id: "eighty-fixed",
    endedAtMs: STARTED_AT_MS + 320_000,
  });
  assert.equal(attempt.id, "eighty-fixed");
  assert.equal(attempt.endReason, "completed");
  assert.equal(attempt.unreachedCount, 0);
  assert.equal(attempt.score, 78);
  assert.equal(attempt.elapsedMs, 320_000);
  assert.equal(Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt), 320_000);
});

test("finalizeAttempt clamps elapsed time and keeps endedAt in step with it", () => {
  const late = attemptFor(5, "cc", { endedAtMs: STARTED_AT_MS + EIGHTY_DURATION_MS + 90_000 });
  assert.equal(late.elapsedMs, EIGHTY_DURATION_MS);
  assert.equal(late.endedAt, new Date(STARTED_AT_MS + EIGHTY_DURATION_MS).toISOString());

  const early = attemptFor(5, "cc", { endedAtMs: STARTED_AT_MS - 5000 });
  assert.equal(early.elapsedMs, 0);
  assert.equal(early.endedAt, early.startedAt);

  const none = attemptFor(5, "");
  assert.equal(none.unreachedCount, EIGHTY_QUESTION_COUNT);
  assert.equal(none.score, -EIGHTY_QUESTION_COUNT);
  assert.equal(none.accuracy, 0);
  assert.equal(none.averageResponseTimeMs, null);
  assert.equal(none.endReason, "time-up");
});

test("finalizeAttempt rejects answers that do not line up with the questions", () => {
  const questions = quizFor(6);
  const options = {
    settings: DEFAULT_EIGHTY_SETTINGS,
    startedAtMs: STARTED_AT_MS,
    endedAtMs: STARTED_AT_MS + 60_000,
  };
  const answers = answersFor(questions, "ccc");

  assert.throws(() => finalizeAttempt(questions, [answers[1], answers[0]], options), RangeError);
  assert.throws(() => finalizeAttempt(questions, answers.slice(1), options), RangeError);
  assert.throws(() => finalizeAttempt(questions, answersFor(quizFor(7), "c"), options), RangeError);
  assert.throws(() => finalizeAttempt(questions.slice(0, 2), answers, options), RangeError);
  assert.throws(
    () => finalizeAttempt(questions, answers, { ...options, startedAtMs: Number.NaN }),
    RangeError,
  );
});

test("isEightyAttempt accepts finalized attempts after a JSON round-trip", () => {
  const attempts = [
    attemptFor(10, "ccwcwscc".repeat(5), { settings: { wrongPenalty: 2, allowSkip: true } }),
    attemptFor(11, "c".repeat(80), { endedAtMs: STARTED_AT_MS + 400_000 }),
    attemptFor(12, ""),
    attemptFor(13, "w".repeat(30)),
    attemptFor(14, "cwc".repeat(7), { startedAtMs: STARTED_AT_MS + 0.4 }),
  ];
  for (const attempt of attempts) {
    assert.equal(isEightyAttempt(attempt), true);
    assert.equal(isEightyAttempt(mutableCopy(attempt)), true);
  }
  assert.ok(attempts[3].score < 0);
});

test("isEightyAttempt rejects values that are not attempts", () => {
  for (const value of [null, undefined, 7, "attempt", [], {}, { version: 1 }]) {
    assert.equal(isEightyAttempt(value), false);
  }
});

test("isEightyAttempt rejects tampered attempts", () => {
  const base = attemptFor(20, "ccwcwsccwc", { settings: { wrongPenalty: 1, allowSkip: true } });
  assert.equal(isEightyAttempt(mutableCopy(base)), true);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tampers: Record<string, (copy: any) => void> = {
    "wrong score": (copy) => {
      copy.score += 1;
    },
    "wrong correct count": (copy) => {
      copy.correctCount += 1;
      copy.incorrectCount -= 1;
    },
    "wrong accuracy": (copy) => {
      copy.accuracy = 100;
    },
    "wrong average time": (copy) => {
      copy.averageResponseTimeMs = 1;
    },
    "missing average time": (copy) => {
      copy.averageResponseTimeMs = null;
    },
    "fractional score": (copy) => {
      copy.score += 0.5;
    },
    "79 answers": (copy) => {
      copy.answers.pop();
    },
    "81 answers": (copy) => {
      copy.answers.push(copy.answers[79]);
    },
    "answers not an array": (copy) => {
      copy.answers = { length: 80 };
    },
    "correct status with a wrong pick": (copy) => {
      const answer = copy.answers[0];
      answer.selectedIndex = (answer.question.correctIndex + 1) % 4;
    },
    "incorrect status with the right pick": (copy) => {
      const answer = copy.answers[2];
      answer.selectedIndex = answer.question.correctIndex;
    },
    "skipped with a pick": (copy) => {
      copy.answers[5].selectedIndex = 0;
    },
    "correct with no pick": (copy) => {
      copy.answers[0].selectedIndex = null;
    },
    "pick out of range": (copy) => {
      copy.answers[2].selectedIndex = 4;
    },
    "unknown status": (copy) => {
      copy.answers[0].status = "blank";
    },
    "moved answer key": (copy) => {
      const question = copy.answers[0].question;
      question.correctIndex = (question.correctIndex + 1) % 4;
    },
    "duplicate options": (copy) => {
      copy.answers[3].question.options[1] = copy.answers[3].question.options[0];
    },
    "three options": (copy) => {
      copy.answers[3].question.options.pop();
    },
    "empty option": (copy) => {
      copy.answers[3].question.options[0] = "";
    },
    "non-string option": (copy) => {
      copy.answers[3].question.options[0] = 12;
    },
    "option with markup": (copy) => {
      copy.answers[3].question.options[0] = "<b>1</b>";
    },
    "overlong option": (copy) => {
      copy.answers[3].question.options[0] = "9".repeat(65);
    },
    "overlong prompt": (copy) => {
      copy.answers[3].question.prompt = "1 + ".repeat(16) + "1";
    },
    "empty prompt": (copy) => {
      copy.answers[3].question.prompt = "";
    },
    "correctIndex out of range": (copy) => {
      copy.answers[40].question.correctIndex = 4;
    },
    "skill that contradicts kind and operation": (copy) => {
      const question = copy.answers[0].question;
      question.skill = question.skill === "integer-addition" ? "decimal-division" : "integer-addition";
    },
    "unknown operation": (copy) => {
      copy.answers[0].question.operation = "modulo";
    },
    "unknown kind": (copy) => {
      copy.answers[0].question.kind = "complex";
    },
    "unknown shape": (copy) => {
      copy.answers[0].question.shape = "essay";
    },
    "reordered indices": (copy) => {
      [copy.answers[0], copy.answers[1]] = [copy.answers[1], copy.answers[0]];
    },
    "index off by one": (copy) => {
      for (const answer of copy.answers) answer.question.index += 1;
    },
    "duplicate question ids": (copy) => {
      copy.answers[1].question.id = copy.answers[0].question.id;
    },
    "unreached before a reached answer": (copy) => {
      const answer = copy.answers[4];
      copy.correctCount -= answer.status === "correct" ? 1 : 0;
      answer.status = "unreached";
      answer.selectedIndex = null;
      answer.responseTimeMs = null;
      answer.answeredAtMs = null;
    },
    "unreached with a time": (copy) => {
      copy.answers[70].responseTimeMs = 1200;
    },
    "answered without a time": (copy) => {
      copy.answers[0].responseTimeMs = null;
    },
    "negative time": (copy) => {
      copy.answers[0].answeredAtMs = -1;
    },
    "bad penalty": (copy) => {
      copy.settings.wrongPenalty = 3;
    },
    "bad unanswered penalty": (copy) => {
      copy.settings.unansweredPenalty = 2;
    },
    "penalty that changes the score": (copy) => {
      copy.settings.wrongPenalty = 2;
    },
    "non-boolean allowSkip": (copy) => {
      copy.settings.allowSkip = "yes";
    },
    "missing settings": (copy) => {
      delete copy.settings;
    },
    "wrong version": (copy) => {
      copy.version = 2;
    },
    "empty id": (copy) => {
      copy.id = "";
    },
    "overlong id": (copy) => {
      copy.id = "x".repeat(101);
    },
    "numeric id": (copy) => {
      copy.id = 17;
    },
    "invalid start date": (copy) => {
      copy.startedAt = "yesterday";
    },
    "non-ISO end date": (copy) => {
      copy.endedAt = new Date(copy.endedAt).toUTCString();
    },
    "elapsed over the limit": (copy) => {
      copy.elapsedMs = EIGHTY_DURATION_MS + 1;
    },
    "elapsed that disagrees with the dates": (copy) => {
      copy.elapsedMs -= 5000;
    },
    "negative elapsed": (copy) => {
      copy.elapsedMs = -1;
    },
    "unknown end reason": (copy) => {
      copy.endReason = "abandoned";
    },
    "completed with unreached questions": (copy) => {
      copy.endReason = "completed";
    },
  };

  for (const [name, tamper] of Object.entries(tampers)) {
    const copy = mutableCopy(base);
    tamper(copy);
    assert.equal(isEightyAttempt(copy), false, `accepted an attempt with ${name}`);
  }

  const finished = mutableCopy(attemptFor(21, "c".repeat(80)));
  assert.equal(isEightyAttempt(finished), true);
  finished.endReason = "time-up";
  assert.equal(isEightyAttempt(finished), false, "accepted time-up with nothing unreached");
});

test("isEightyAttempt allows float noise in stored totals", () => {
  const copy = mutableCopy(attemptFor(22, "ccwccwc"));
  copy.accuracy += 1e-9;
  copy.averageResponseTimeMs += 1e-9;
  assert.equal(isEightyAttempt(copy), true);
});

test("normalizeAttempts keeps valid attempts, one per id, newest first", () => {
  const day = 24 * 60 * 60 * 1000;
  const oldest = attemptFor(30, "ccw", { id: "eighty-a", startedAtMs: STARTED_AT_MS });
  const newest = attemptFor(31, "cccc", { id: "eighty-b", startedAtMs: STARTED_AT_MS + 2 * day });
  const middle = attemptFor(32, "cw", { id: "eighty-c", startedAtMs: STARTED_AT_MS + day });
  const duplicate = attemptFor(33, "c", { id: "eighty-b", startedAtMs: STARTED_AT_MS + 5 * day });
  const broken = { ...mutableCopy(middle), id: "eighty-d", score: 99 };

  const normalized = normalizeAttempts([
    oldest,
    null,
    newest,
    "junk",
    middle,
    broken,
    duplicate,
    mutableCopy(oldest),
  ]);
  assert.deepEqual(
    normalized.map((attempt) => attempt.id),
    ["eighty-b", "eighty-c", "eighty-a"],
  );
  assert.equal(normalized[0], newest);
  assert.equal(normalized[2], oldest);

  assert.deepEqual(normalizeAttempts([]), []);
  assert.deepEqual(normalizeAttempts([{}, 3, undefined]), []);

  const tiedFirst = attemptFor(34, "c", { id: "eighty-y" });
  const tiedSecond = attemptFor(35, "c", { id: "eighty-x" });
  assert.deepEqual(
    normalizeAttempts([tiedFirst, tiedSecond]).map((attempt) => attempt.id),
    ["eighty-x", "eighty-y"],
  );
});
