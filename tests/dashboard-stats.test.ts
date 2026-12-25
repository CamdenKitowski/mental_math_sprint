import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import type { CategoryId } from "../app/categories.ts";
import {
  activityByDay,
  isSprintRound,
  mergeRounds,
  operationTotals,
  overviewOf,
  scoreEntries,
  sprintBrackets,
  sprintRoundFromRun,
} from "../app/dashboard/stats.ts";
import type { ScoreEntry, SprintRound } from "../app/dashboard/types.ts";
import { createAnswer, finalizeAttempt, generateQuiz } from "../app/eighty/domain.ts";
import type { EightyAttempt } from "../app/eighty/types.ts";
import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type GameRun,
  type Problem,
} from "../app/game-domain.ts";
import { loadRun, loadSprintRounds } from "../app/game-storage.ts";

// Clocks change here on 8 March and 1 November 2026, so days are not all 24 hours.
process.env.TZ = "America/New_York";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Local time in 2026. */
function local(month: number, day: number, hour = 12, minute = 0): Date {
  return new Date(2026, month - 1, day, hour, minute);
}

const NOW = local(6, 15);

/** A round with the given totals, all addition at a second each unless overridden. */
function makeRound(id: string, overrides: Partial<SprintRound> = {}): SprintRound {
  const correct = overrides.correct ?? 9;
  const incorrect = overrides.incorrect ?? 1;
  const answered = correct + incorrect;
  return Object.freeze({
    id,
    endedAt: NOW.toISOString(),
    duration: 120,
    categoryId: "classic",
    score: correct,
    answered,
    correct,
    incorrect,
    accuracy: answered > 0 ? (correct / answered) * 100 : 0,
    averageResponseTimeMs: answered > 0 ? 1000 : null,
    elapsedMs: 120_000,
    operations:
      answered > 0 ? { addition: { answered, correct, responseTimeMs: answered * 1000 } } : {},
    ...overrides,
  });
}

/** A small repeatable generator (LCG), so every run of the tests sees the same quiz. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

/** A quiz answering one question per mark: c correct, x wrong, s skipped. The rest are unreached. */
function makeAttempt(id: string, marks: string, timeMs = 3000, endedAt = NOW): EightyAttempt {
  const questions = generateQuiz({ rng: seededRandom(7) });
  const startedAtMs = endedAt.getTime() - 480_000;
  const answers = [...marks].map((mark, index) => {
    const { correctIndex } = questions[index];
    return createAnswer(
      questions[index],
      mark === "s" ? null : mark === "c" ? correctIndex : (correctIndex + 1) % 4,
      {
        attemptStartedAtMs: startedAtMs,
        questionStartedAtMs: startedAtMs + index * timeMs,
        answeredAtMs: startedAtMs + (index + 1) * timeMs,
      },
    );
  });
  return finalizeAttempt(questions, answers, {
    settings: { wrongPenalty: 2, allowSkip: true },
    startedAtMs,
    endedAtMs: endedAt.getTime(),
    id,
  });
}

/** One entry of ten answers at each time. */
function entriesAt(...dates: Date[]): ScoreEntry[] {
  return scoreEntries(
    dates.map((date, index) => makeRound(`r${index}`, { endedAt: date.toISOString() })),
    [],
  );
}

const plus: Problem = { id: "p1", operation: "addition", left: 2, right: 3, operator: "+", answer: 5, prompt: "2 + 3" };
const times: Problem = { id: "p2", operation: "multiplication", left: 4, right: 6, operator: "×", answer: 24, prompt: "4 × 6" };

/** A classic one-minute round of [problem, typed answer, time] plus a last problem left unanswered. */
function makeRun(id: string, answers: [Problem, string, number][]): GameRun {
  const startedAtMs = NOW.getTime();
  return finalizeGameRun(
    { ...cloneDefaultSettings(), duration: 60 },
    answers.map(([problem, typed, ms], index) =>
      createAnswerLog(problem, typed, {
        id: `${id}-${index}`,
        problemStartedAtMs: startedAtMs,
        answeredAtMs: startedAtMs + ms,
      }),
    ),
    {
      id,
      startedAtMs,
      endedAtMs: startedAtMs + 60_000,
      finalProblem: times,
      finalProblemStartedAtMs: startedAtMs + 59_000,
    },
  );
}

/* sprintRoundFromRun, isSprintRound, mergeRounds */

test("a run becomes a round with a tally per operation, ignoring the unanswered problem", () => {
  const run = makeRun("run", [[plus, "5", 400], [plus, "6", 1000], [times, "24", 700]]);
  const round = sprintRoundFromRun(run);
  assert.deepEqual(round, {
    id: "run",
    endedAt: run.endedAt,
    duration: 60,
    categoryId: "classic",
    score: 2,
    answered: 3,
    correct: 2,
    incorrect: 1,
    accuracy: (2 / 3) * 100,
    averageResponseTimeMs: 700,
    elapsedMs: 60_000,
    operations: {
      addition: { answered: 2, correct: 1, responseTimeMs: 1400 },
      multiplication: { answered: 1, correct: 1, responseTimeMs: 700 },
    },
  });
  assert.ok(isSprintRound(JSON.parse(JSON.stringify(round))));
});

test("a run with nothing answered has no operations", () => {
  const round = sprintRoundFromRun(makeRun("idle", []));
  assert.deepEqual(round.operations, {});
  assert.equal(round.answered, 0);
  assert.equal(round.averageResponseTimeMs, null);
  assert.ok(isSprintRound(round));
});

test("malformed rounds are refused", () => {
  const good = makeRound("good");
  assert.ok(isSprintRound(good));
  for (const bad of [
    null,
    [],
    "round",
    {},
    { ...good, id: "" },
    { ...good, endedAt: "yesterday" },
    { ...good, duration: 45 },
    { ...good, categoryId: undefined },
    { ...good, score: "9" },
    { ...good, score: -1 },
    { ...good, answered: 11 },
    { ...good, accuracy: 101 },
    { ...good, averageResponseTimeMs: undefined },
    { ...good, elapsedMs: Number.NaN },
    { ...good, operations: null },
    { ...good, operations: { powers: { answered: 1, correct: 1, responseTimeMs: 1 } } },
    { ...good, operations: { addition: { answered: 1, correct: 2, responseTimeMs: 1 } } },
    { ...good, operations: { addition: null } },
  ]) {
    assert.equal(isSprintRound(bad), false, JSON.stringify(bad));
  }
});

test("merging keeps one round per id, newest first, and leaves the lists alone", () => {
  const older = makeRound("older", { endedAt: local(6, 1).toISOString() });
  const newer = makeRound("newer", { endedAt: local(6, 2).toISOString() });
  const first = Object.freeze([older]);
  assert.deepEqual(mergeRounds(first, [older, newer]).map((round) => round.id), ["newer", "older"]);
  assert.equal(first.length, 1);
  assert.deepEqual(mergeRounds(), []);
});

/* scoreEntries */

test("both games share one list, newest first", () => {
  const entries = scoreEntries(
    [
      makeRound("classic", { endedAt: local(6, 3).toISOString() }),
      makeRound("tables", { endedAt: local(6, 1).toISOString(), categoryId: "times-tables", duration: 30 }),
    ],
    [makeAttempt("quiz", "cccx", 3000, local(6, 2))],
  );
  assert.deepEqual(
    entries.map(({ game, id, label }) => [game, id, label]),
    [
      ["sprint", "classic", "Classic, 2 min"],
      ["eighty", "quiz", "80 in 8"],
      ["sprint", "tables", "Times tables, 30 sec"],
    ],
  );
});

test("a quiz's score can be negative without touching its other totals", () => {
  const [entry] = scoreEntries([], [makeAttempt("bad", "cxxs")]);
  // 1 right, 2 wrong at −2, 1 skipped and 76 unreached at −1.
  assert.equal(entry.score, -80);
  assert.equal(entry.answered, 3);
  assert.equal(entry.correct, 1);
});

/* overviewOf */

test("an empty history has no averages", () => {
  assert.deepEqual(overviewOf([], NOW), {
    rounds: 0,
    answered: 0,
    correct: 0,
    accuracy: null,
    averageResponseTimeMs: null,
    practiceMs: 0,
    dayStreak: 0,
  });
});

test("one round's overview is that round", () => {
  assert.deepEqual(overviewOf(scoreEntries([makeRound("only")], []), NOW), {
    rounds: 1,
    answered: 10,
    correct: 9,
    accuracy: 90,
    averageResponseTimeMs: 1000,
    practiceMs: 120_000,
    dayStreak: 1,
  });
});

test("accuracy and time are weighted by answers, not averaged per round", () => {
  const overview = overviewOf(
    scoreEntries(
      [makeRound("long", { correct: 90, incorrect: 0 })],
      // Skipped and unreached questions are not answers.
      [makeAttempt("short", "xxxxxxxxxxss", 5000)],
    ),
    NOW,
  );
  assert.equal(overview.answered, 100);
  assert.equal(overview.accuracy, 90);
  assert.equal(overview.averageResponseTimeMs, 1400);
  assert.equal(overview.practiceMs, 600_000);
});

test("a round with nothing answered counts as a round but not toward averages", () => {
  const idle = makeRound("idle", { correct: 0, incorrect: 0 });
  const alone = overviewOf(scoreEntries([idle], []), NOW);
  assert.equal(alone.rounds, 1);
  assert.equal(alone.accuracy, null);
  assert.equal(alone.averageResponseTimeMs, null);
  assert.equal(alone.dayStreak, 1);

  const both = overviewOf(scoreEntries([idle, makeRound("real")], []), NOW);
  assert.equal(both.accuracy, 90);
  assert.equal(both.averageResponseTimeMs, 1000);
});

/* Streak */

test("a streak may end today or yesterday, but not earlier", () => {
  assert.equal(overviewOf(entriesAt(local(6, 13), local(6, 14), local(6, 15)), NOW).dayStreak, 3);
  assert.equal(overviewOf(entriesAt(local(6, 13), local(6, 14)), NOW).dayStreak, 2);
  assert.equal(overviewOf(entriesAt(local(6, 12), local(6, 13)), NOW).dayStreak, 0);
});

test("a missed day ends the streak and several rounds in a day count once", () => {
  const entries = entriesAt(local(6, 12), local(6, 14), local(6, 15, 0, 1), local(6, 15, 11));
  assert.equal(overviewOf(entries, NOW).dayStreak, 2);
});

test("streak days are local: two minutes across midnight make two days", () => {
  const entries = entriesAt(local(6, 14, 23, 59), local(6, 15, 0, 1));
  assert.equal(overviewOf(entries, NOW).dayStreak, 2);
});

test("both games keep one streak going", () => {
  const entries = scoreEntries(
    [makeRound("today")],
    [makeAttempt("yesterday", "c", 3000, local(6, 14))],
  );
  assert.equal(overviewOf(entries, NOW).dayStreak, 2);
});

test("a streak survives both clock changes", () => {
  const spring = [6, 7, 8, 9].map((day) => local(3, day, 23, 30));
  assert.equal(overviewOf(entriesAt(...spring), local(3, 9, 23, 45)).dayStreak, 4);
  const autumn = [31, 32, 33].map((day) => local(10, day, 0, 15));
  assert.equal(overviewOf(entriesAt(...autumn), local(11, 2, 0, 30)).dayStreak, 3);
});

/* activityByDay */

test("activity covers each local day up to today, with zeros for quiet ones", () => {
  const entries = scoreEntries(
    [
      makeRound("a", { endedAt: local(6, 15, 0, 5).toISOString() }),
      makeRound("b", { endedAt: local(6, 13, 23, 55).toISOString() }),
      makeRound("c", { endedAt: local(6, 13, 8).toISOString() }),
      makeRound("too old", { endedAt: local(6, 12, 23, 59).toISOString() }),
    ],
    [makeAttempt("quiz", "ccxs", 3000, local(6, 13))],
  );
  assert.deepEqual(activityByDay(entries, 3, NOW), [
    { date: "2026-06-13", sprint: 20, eighty: 3 },
    { date: "2026-06-14", sprint: 0, eighty: 0 },
    { date: "2026-06-15", sprint: 10, eighty: 0 },
  ]);
});

test("activity neither repeats nor skips a day when the clocks change", () => {
  const dates = (now: Date) => activityByDay([], 4, now).map((day) => day.date);
  assert.deepEqual(dates(local(3, 9, 0, 30)), ["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"]);
  assert.deepEqual(dates(local(11, 2, 23, 30)), ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02"]);
});

/* operationTotals */

test("operations are pooled over both games, in a fixed order", () => {
  const attempt = makeAttempt("quiz", "c".repeat(30) + "x".repeat(10) + "ss", 4000);
  const quizAdditions = attempt.answers.filter(
    ({ question, status }) =>
      question.operation === "addition" && (status === "correct" || status === "incorrect"),
  );
  const quizCorrect = quizAdditions.filter(({ status }) => status === "correct").length;
  assert.ok(quizAdditions.length > 0);

  const totals = operationTotals([makeRound("a"), makeRound("b")], [attempt]);
  assert.deepEqual(
    totals.map((total) => total.operation),
    ["addition", "subtraction", "multiplication", "division"],
  );
  assert.equal(totals.reduce((sum, total) => sum + total.answered, 0), 60);

  const answered = 20 + quizAdditions.length;
  assert.equal(totals[0].answered, answered);
  assert.equal(totals[0].correct, 18 + quizCorrect);
  assert.equal(totals[0].accuracy, ((18 + quizCorrect) / answered) * 100);
  assert.equal(totals[0].averageResponseTimeMs, (20_000 + quizAdditions.length * 4000) / answered);
});

test("operations never answered are listed with no averages", () => {
  const totals = operationTotals([], []);
  assert.equal(totals.length, 4);
  for (const { answered, correct, accuracy, averageResponseTimeMs } of totals) {
    assert.deepEqual([answered, correct, accuracy, averageResponseTimeMs], [0, 0, null, null]);
  }
});

/* sprintBrackets */

test("brackets split by category and length, most played first", () => {
  const day = (n: number) => ({ endedAt: local(6, n).toISOString() });
  const brackets = sprintBrackets([
    makeRound("c1", { ...day(1), correct: 30 }),
    makeRound("c2", { ...day(2), correct: 50 }),
    makeRound("c3", { ...day(3), correct: 40 }),
    makeRound("minute", { ...day(4), duration: 60 }),
    makeRound("tables", { ...day(5), categoryId: "times-tables" }),
  ]);
  assert.deepEqual(
    brackets.map(({ key, label }) => [key, label]),
    [
      ["classic|120", "Classic, 2 min"],
      // One round each, so the more recent goes first.
      ["times-tables|120", "Times tables, 2 min"],
      ["classic|60", "Classic, 1 min"],
    ],
  );
  const [classic] = brackets;
  assert.deepEqual(classic.rounds.map((round) => round.id), ["c1", "c2", "c3"]);
  assert.equal(classic.best.id, "c2");
  assert.equal(classic.latest.id, "c3");
  assert.equal(classic.averageScore, 40);
  assert.deepEqual(sprintBrackets([]), []);
});

test("equal scores rank like the leaderboard: accuracy, then speed, then recency", () => {
  const bestOf = (...rounds: SprintRound[]) => sprintBrackets(rounds)[0].best.id;
  const base = makeRound("base", { endedAt: local(6, 1).toISOString() });
  assert.equal(bestOf(base, makeRound("cleaner", { incorrect: 0 })), "cleaner");
  assert.equal(bestOf(base, makeRound("slower", { averageResponseTimeMs: 1500 })), "base");
  assert.equal(bestOf(base, makeRound("recent")), "recent");
});

test("custom setups with the same name show their ranges", () => {
  const small: CategoryId = "custom:addition:addition=1_10,1_10";
  const large: CategoryId = "custom:addition:addition=2_100,2_100";
  const rounds = [makeRound("s", { categoryId: small }), makeRound("l", { categoryId: large })];
  const expected = ["Addition · 1–10 + 1–10, 2 min", "Addition · 2–100 + 2–100, 2 min"];
  assert.deepEqual(sprintBrackets(rounds).map((bracket) => bracket.label).sort(), expected);
  assert.deepEqual(scoreEntries(rounds, []).map((entry) => entry.label).sort(), expected);
  assert.equal(sprintBrackets([rounds[0]])[0].label, "Addition, 2 min");
});

test("every round counts, however many share one length", () => {
  const rounds = Array.from({ length: 65 }, (_, index) => makeRound(`r${index}`));
  assert.equal(sprintBrackets(rounds)[0].rounds.length, 65);
  assert.equal(overviewOf(scoreEntries(rounds, []), NOW).answered, 650);
});

/* Loading */

function respondWith(body: unknown, status = 200): string[] {
  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    urls.push(String(input));
    return typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status });
  };
  return urls;
}

test("loadSprintRounds keeps the valid rounds, with no cap", async () => {
  const rounds = Array.from({ length: 65 }, (_, index) => makeRound(`r${index}`));
  const urls = respondWith({ rounds: [...rounds, { id: "bad" }, null] });
  assert.deepEqual(await loadSprintRounds(), rounds);
  assert.deepEqual(urls, ["/api/rounds"]);
});

test("loadRun asks for one id, escaped, and checks what comes back", async () => {
  const run = makeRun("run", [[plus, "5", 400]]);
  const urls = respondWith({ run });
  assert.deepEqual(await loadRun("a&b=c"), JSON.parse(JSON.stringify(run)));
  assert.deepEqual(urls, ["/api/runs?id=a%26b%3Dc"]);

  respondWith({ run: { ...run, score: 99 } });
  assert.equal(await loadRun("run"), null);
});

test("both loaders resolve to null on any failure", async () => {
  const failures = [
    () => respondWith({ error: "Run not found." }, 404),
    () => respondWith({ error: "down" }, 503),
    () => respondWith("not json"),
    () => respondWith({ something: "else" }),
    () => {
      globalThis.fetch = async () => {
        throw new TypeError("offline");
      };
    },
  ];
  for (const fail of failures) {
    fail();
    assert.equal(await loadRun("run"), null);
    assert.equal(await loadSprintRounds(), null);
  }
});
