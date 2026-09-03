import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_GAME_SETTINGS,
  DURATION_OPTIONS,
  cloneDefaultSettings,
  createAnswerLog,
  createUnansweredLog,
  finalizeGameRun,
  generateProblem,
  getLeaderboardForDuration,
  groupLeaderboardByDuration,
  parseIntegerAnswer,
  randomIntInclusive,
  summarizeLogs,
  validateGameSettings,
  validateRange,
  type DurationSeconds,
  type GameRun,
  type GameSettings,
  type Operation,
} from "../app/game-domain.ts";

function sequenceRandom(...values: number[]): () => number {
  let index = 0;
  return () => {
    assert.ok(index < values.length, "random source was read more times than expected");
    return values[index++];
  };
}

function settingsFor(
  operations: readonly Operation[],
  ranges: GameSettings["ranges"] = cloneDefaultSettings().ranges,
): GameSettings {
  return {
    duration: 120,
    operations,
    ranges,
  };
}

test("exposes the reference durations and independent default settings", () => {
  assert.deepEqual(DURATION_OPTIONS, [30, 60, 120, 300, 600]);
  assert.equal(DEFAULT_GAME_SETTINGS.duration, 120);
  assert.deepEqual(DEFAULT_GAME_SETTINGS.operations, [
    "addition",
    "subtraction",
    "multiplication",
    "division",
  ]);
  assert.deepEqual(DEFAULT_GAME_SETTINGS.ranges, {
    addition: {
      left: { min: 2, max: 100 },
      right: { min: 2, max: 100 },
    },
    multiplication: {
      left: { min: 2, max: 12 },
      right: { min: 2, max: 100 },
    },
  });

  const clone = cloneDefaultSettings();
  assert.deepEqual(clone, DEFAULT_GAME_SETTINGS);
  assert.notEqual(clone, DEFAULT_GAME_SETTINGS);
  assert.notEqual(clone.operations, DEFAULT_GAME_SETTINGS.operations);
  assert.notEqual(clone.ranges.addition.left, DEFAULT_GAME_SETTINGS.ranges.addition.left);
});

test("generates deterministic problems for every operation", () => {
  const ranges = {
    addition: {
      left: { min: 4, max: 4 },
      right: { min: 7, max: 7 },
    },
    multiplication: {
      left: { min: 3, max: 3 },
      right: { min: 8, max: 8 },
    },
  } as const;

  const cases = [
    ["addition", 4, 7, "+", 11, "4 + 7"],
    ["subtraction", 11, 4, "−", 7, "11 − 4"],
    ["multiplication", 3, 8, "×", 24, "3 × 8"],
    ["division", 24, 3, "÷", 8, "24 ÷ 3"],
  ] as const;

  for (const [operation, left, right, operator, answer, prompt] of cases) {
    const problem = generateProblem(settingsFor([operation], ranges), {
      id: `problem-${operation}`,
      rng: sequenceRandom(0, 0, 0),
    });
    assert.deepEqual(problem, {
      id: `problem-${operation}`,
      operation,
      left,
      right,
      operator,
      answer,
      prompt,
    });
  }
});

test("subtraction and division are exact inverse problems", () => {
  const ranges = {
    addition: {
      left: { min: -5, max: -5 },
      right: { min: 12, max: 12 },
    },
    multiplication: {
      left: { min: -1, max: 1 },
      right: { min: 9, max: 9 },
    },
  } as const;

  const subtraction = generateProblem(settingsFor(["subtraction"], ranges), {
    id: "subtraction",
    rng: sequenceRandom(0, 0, 0),
  });
  assert.equal(subtraction.left - subtraction.right, subtraction.answer);
  assert.deepEqual(
    [subtraction.left, subtraction.right, subtraction.answer],
    [7, -5, 12],
  );

  const negativeDivisor = generateProblem(settingsFor(["division"], ranges), {
    id: "division-negative",
    rng: sequenceRandom(0, 0, 0),
  });
  const positiveDivisor = generateProblem(settingsFor(["division"], ranges), {
    id: "division-positive",
    rng: sequenceRandom(0, 0.999_999, 0),
  });

  assert.equal(negativeDivisor.right, -1);
  assert.equal(positiveDivisor.right, 1);
  for (const problem of [negativeDivisor, positiveDivisor]) {
    assert.notEqual(problem.right, 0);
    assert.equal(problem.left / problem.right, problem.answer);
    assert.equal(problem.answer, 9);
  }
});

test("chooses only from enabled operations", () => {
  const settings = settingsFor(["addition", "division"]);
  const first = generateProblem(settings, {
    id: "first",
    rng: sequenceRandom(0, 0, 0),
  });
  const last = generateProblem(settings, {
    id: "last",
    rng: sequenceRandom(0.999_999, 0, 0),
  });

  assert.equal(first.operation, "addition");
  assert.equal(last.operation, "division");
  assert.ok(
    [first, last].every((problem) => settings.operations.includes(problem.operation)),
  );
});

test("includes range boundaries and rejects invalid ranges and settings", () => {
  assert.equal(randomIntInclusive(-3, 7, () => 0), -3);
  assert.equal(randomIntInclusive(-3, 7, () => 0.999_999_999), 7);
  assert.deepEqual(validateRange({ min: -3, max: 7 }), []);

  assert.match(validateRange({ min: 4, max: 3 })[0], /minimum/i);
  assert.match(validateRange({ min: 1.5, max: 3 })[0], /whole numbers/i);
  assert.match(validateRange({ min: 0, max: 1_000_000 })[0], /more than/i);
  assert.throws(() => randomIntInclusive(0, 1, () => 1), /random source/i);

  const emptyOperations = {
    ...cloneDefaultSettings(),
    operations: [],
  } satisfies GameSettings;
  assert.equal(validateGameSettings(emptyOperations).valid, false);
  assert.match(validateGameSettings(emptyOperations).errors.join(" "), /at least one/i);

  const duplicateOperations = {
    ...cloneDefaultSettings(),
    operations: ["addition", "addition"],
  } satisfies GameSettings;
  assert.equal(validateGameSettings(duplicateOperations).valid, false);
  assert.match(validateGameSettings(duplicateOperations).errors.join(" "), /only be selected once/i);

  const invalidDuration = {
    ...cloneDefaultSettings(),
    duration: 45 as DurationSeconds,
  };
  assert.equal(validateGameSettings(invalidDuration).valid, false);
  assert.match(validateGameSettings(invalidDuration).errors.join(" "), /round lengths/i);

  const zeroOnlyDivisor = {
    ...cloneDefaultSettings(),
    operations: ["division"],
    ranges: {
      ...cloneDefaultSettings().ranges,
      multiplication: {
        left: { min: 0, max: 0 },
        right: { min: 2, max: 10 },
      },
    },
  } satisfies GameSettings;
  assert.equal(validateGameSettings(zeroOnlyDivisor).valid, false);
  assert.match(validateGameSettings(zeroOnlyDivisor).errors.join(" "), /non-zero/i);

  const unsafeArithmetic = {
    ...cloneDefaultSettings(),
    ranges: {
      addition: {
        left: { min: Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER },
        right: { min: Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER },
      },
      multiplication: cloneDefaultSettings().ranges.multiplication,
    },
  } satisfies GameSettings;
  assert.equal(validateGameSettings(unsafeArithmetic).valid, false);
  assert.match(validateGameSettings(unsafeArithmetic).errors.join(" "), /safe integer/i);

  const cancellingExtremes = {
    ...cloneDefaultSettings(),
    ranges: {
      addition: {
        left: { min: Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER },
        right: { min: -Number.MAX_SAFE_INTEGER, max: -Number.MAX_SAFE_INTEGER },
      },
      multiplication: cloneDefaultSettings().ranges.multiplication,
    },
  } satisfies GameSettings;
  assert.equal(validateGameSettings(cancellingExtremes).valid, true);
});

test("parses only complete, safe base-10 integers", () => {
  const validCases = new Map<string, number>([
    ["0", 0],
    ["  -42  ", -42],
    ["+17", 17],
    ["007", 7],
    [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ]);
  for (const [input, expected] of validCases) {
    assert.equal(parseIntegerAnswer(input), expected, input);
  }

  for (const input of [
    "",
    "   ",
    "1.0",
    "1e2",
    "0x10",
    "4 2",
    "--1",
    "Infinity",
    String(Number.MAX_SAFE_INTEGER + 1),
  ]) {
    assert.equal(parseIntegerAnswer(input), null, input);
  }
});

test("creates answer states and summarizes attempts separately from unanswered", () => {
  const problem = generateProblem(settingsFor(["addition"]), {
    id: "problem-correct",
    rng: sequenceRandom(0, 0, 0),
  });
  const otherProblem = { ...problem, id: "problem-incorrect" };
  const finalProblem = { ...problem, id: "problem-unanswered" };

  const correct = createAnswerLog(problem, "4", {
    id: "answer-correct",
    problemStartedAtMs: 100,
    answeredAtMs: 350,
  });
  const incorrect = createAnswerLog(otherProblem, "5", {
    id: "answer-incorrect",
    problemStartedAtMs: 100,
    answeredAtMs: 450,
  });
  const unanswered = createUnansweredLog(finalProblem, {
    id: "answer-unanswered",
    problemStartedAtMs: 500,
    endedAtMs: 900,
  });

  assert.deepEqual(
    [correct.status, correct.userAnswer, correct.isCorrect, correct.responseTimeMs],
    ["correct", 4, true, 250],
  );
  assert.deepEqual(
    [incorrect.status, incorrect.userAnswer, incorrect.isCorrect, incorrect.responseTimeMs],
    ["incorrect", 5, false, 350],
  );
  assert.deepEqual(
    [unanswered.status, unanswered.userAnswer, unanswered.isCorrect, unanswered.responseTimeMs],
    ["unanswered", null, null, 400],
  );

  assert.deepEqual(summarizeLogs([correct, incorrect, unanswered]), {
    score: 1,
    correctCount: 1,
    incorrectCount: 1,
    unansweredCount: 1,
    attemptedCount: 2,
    problemsSeen: 3,
    accuracy: 50,
    averageResponseTimeMs: 300,
  });
  assert.deepEqual(summarizeLogs([unanswered]), {
    score: 0,
    correctCount: 0,
    incorrectCount: 0,
    unansweredCount: 1,
    attemptedCount: 0,
    problemsSeen: 1,
    accuracy: 0,
    averageResponseTimeMs: null,
  });
});

test("finalizes a run with exactly one final unanswered problem", () => {
  const settings = settingsFor(["addition"]);
  const answeredProblem = generateProblem(settings, {
    id: "problem-answered",
    rng: sequenceRandom(0, 0, 0),
  });
  const finalProblem = { ...answeredProblem, id: "problem-visible-at-timeout" };
  const answer = createAnswerLog(answeredProblem, "4", {
    id: "answer",
    answeredAtMs: 1_000,
  });
  const sourceLogs = [answer];

  const run = finalizeGameRun(settings, sourceLogs, {
    id: "run",
    startedAtMs: 0,
    endedAtMs: 30_000,
    finalProblem,
    finalProblemStartedAtMs: 20_000,
    rng: () => 0,
  });

  assert.equal(sourceLogs.length, 1, "finalization must not mutate caller logs");
  assert.equal(run.elapsedMs, 30_000);
  assert.equal(run.startedAt, "1970-01-01T00:00:00.000Z");
  assert.equal(run.endedAt, "1970-01-01T00:00:30.000Z");
  assert.deepEqual(run.logs.map((log) => log.status), ["correct", "unanswered"]);
  assert.equal(run.logs[1].problem.id, finalProblem.id);
  assert.equal(run.logs[1].responseTimeMs, 10_000);
  assert.deepEqual(
    {
      score: run.score,
      attempted: run.attemptedCount,
      unanswered: run.unansweredCount,
      seen: run.problemsSeen,
      accuracy: run.accuracy,
    },
    { score: 1, attempted: 1, unanswered: 1, seen: 2, accuracy: 100 },
  );

  const alreadyLogged = finalizeGameRun(settings, sourceLogs, {
    id: "run-without-duplicate",
    startedAtMs: 0,
    endedAtMs: 30_000,
    finalProblem: answeredProblem,
  });
  assert.equal(alreadyLogged.logs.length, 1);
});

function makeRun({
  id,
  duration = 30,
  score,
  accuracy,
  averageResponseTimeMs,
  endedAt,
}: {
  id: string;
  duration?: DurationSeconds;
  score: number;
  accuracy: number;
  averageResponseTimeMs: number | null;
  endedAt: string;
}): GameRun {
  return {
    id,
    startedAt: "2025-01-01T00:00:00.000Z",
    endedAt,
    elapsedMs: duration * 1_000,
    duration,
    settings: { ...cloneDefaultSettings(), duration },
    score,
    correctCount: score,
    incorrectCount: 0,
    unansweredCount: 0,
    attemptedCount: score,
    problemsSeen: score,
    accuracy,
    averageResponseTimeMs,
    logs: [],
  };
}

test("filters leaderboards by duration and applies every ranking tie-break", () => {
  const runs = [
    makeRun({
      id: "low-accuracy",
      score: 10,
      accuracy: 90,
      averageResponseTimeMs: 100,
      endedAt: "2027-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "slow-but-new",
      score: 10,
      accuracy: 100,
      averageResponseTimeMs: 1_000,
      endedAt: "2027-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "old",
      score: 10,
      accuracy: 100,
      averageResponseTimeMs: 900,
      endedAt: "2025-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "bravo",
      score: 10,
      accuracy: 100,
      averageResponseTimeMs: 900,
      endedAt: "2026-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "alpha",
      score: 10,
      accuracy: 100,
      averageResponseTimeMs: 900,
      endedAt: "2026-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "highest-score",
      score: 11,
      accuracy: 50,
      averageResponseTimeMs: 2_000,
      endedAt: "2024-01-01T00:00:00.000Z",
    }),
    makeRun({
      id: "sixty-seconds",
      duration: 60,
      score: 99,
      accuracy: 100,
      averageResponseTimeMs: 1,
      endedAt: "2028-01-01T00:00:00.000Z",
    }),
  ];
  const originalOrder = runs.map((run) => run.id);

  assert.deepEqual(
    getLeaderboardForDuration(runs, 30).map((run) => run.id),
    [
      "highest-score",
      "alpha",
      "bravo",
      "old",
      "slow-but-new",
      "low-accuracy",
    ],
  );
  assert.deepEqual(
    getLeaderboardForDuration(runs, 30, 2.9).map((run) => run.id),
    ["highest-score", "alpha"],
  );
  assert.deepEqual(runs.map((run) => run.id), originalOrder);

  const grouped = groupLeaderboardByDuration(runs);
  assert.deepEqual(grouped[60].map((run) => run.id), ["sixty-seconds"]);
  assert.equal(grouped[30].some((run) => run.duration !== 30), false);
  assert.deepEqual(grouped[120], []);
  assert.deepEqual(grouped[300], []);
  assert.deepEqual(grouped[600], []);
});
