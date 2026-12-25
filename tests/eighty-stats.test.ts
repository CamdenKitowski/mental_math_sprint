import assert from "node:assert/strict";
import { test } from "node:test";

import { EIGHTY_SKILLS, skillParts } from "../app/eighty/labels.ts";
import {
  attemptSeries,
  kindBreakdown,
  operationBreakdown,
  overviewStats,
  paceByBlock,
  recentMisses,
  responseTimeDistribution,
  skillBreakdown,
} from "../app/eighty/stats.ts";
import {
  EIGHTY_QUESTION_COUNT,
  type EightyAnswer,
  type EightyAnswerStatus,
  type EightyAttempt,
  type EightyQuestion,
  type EightySkillId,
  type EightyWrongPenalty,
  type GroupStats,
} from "../app/eighty/types.ts";

interface AttemptSpec {
  id: string;
  endedAt: Date;
  /** One character per question from the first: c correct, x incorrect, s skipped. The rest are unreached. */
  marks: string;
  /** Time on each reached question: one value for all, or one per mark. Default 1000. */
  times?: number | readonly number[];
  /** Skills of the leading questions. Any question past the list cycles through EIGHTY_SKILLS. */
  skills?: readonly EightySkillId[];
  wrongPenalty?: EightyWrongPenalty;
}

const STATUS_BY_MARK: Readonly<Record<string, EightyAnswerStatus>> = {
  c: "correct",
  x: "incorrect",
  s: "skipped",
};

/**
 * The question at `index` has the prompt "Q<index + 1>" and the options
 * index×10 … index×10+3. The right one is at index % 4; a wrong answer picks the next.
 */
function makeQuestion(index: number, skill: EightySkillId): EightyQuestion {
  const base = index * 10;
  return Object.freeze({
    id: `q${index}`,
    index,
    ...skillParts(skill),
    skill,
    shape: "direct" as const,
    prompt: `Q${index + 1}`,
    options: Object.freeze([`${base}`, `${base + 1}`, `${base + 2}`, `${base + 3}`]),
    correctIndex: index % 4,
  });
}

/** Builds a frozen, valid 80-answer attempt and works out its totals. */
function makeAttempt(spec: AttemptSpec): EightyAttempt {
  const wrongPenalty = spec.wrongPenalty ?? 1;
  const answers: EightyAnswer[] = [];
  let clockMs = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;
  let answeredTimeMs = 0;

  for (let index = 0; index < EIGHTY_QUESTION_COUNT; index += 1) {
    const skill = spec.skills?.[index] ?? EIGHTY_SKILLS[index % EIGHTY_SKILLS.length];
    const question = makeQuestion(index, skill);
    const mark = spec.marks[index];

    if (mark === undefined) {
      answers.push(
        Object.freeze({
          question,
          selectedIndex: null,
          status: "unreached" as const,
          responseTimeMs: null,
          answeredAtMs: null,
        }),
      );
      continue;
    }

    const status = STATUS_BY_MARK[mark];
    assert.ok(status, `unknown mark "${mark}"`);
    const responseTimeMs =
      typeof spec.times === "number" ? spec.times : (spec.times?.[index] ?? 1000);
    clockMs += responseTimeMs;

    let selectedIndex: number | null = null;
    if (status === "correct") {
      selectedIndex = question.correctIndex;
      correctCount += 1;
      answeredTimeMs += responseTimeMs;
    } else if (status === "incorrect") {
      selectedIndex = (question.correctIndex + 1) % 4;
      incorrectCount += 1;
      answeredTimeMs += responseTimeMs;
    } else {
      skippedCount += 1;
    }

    answers.push(
      Object.freeze({ question, selectedIndex, status, responseTimeMs, answeredAtMs: clockMs }),
    );
  }

  const answeredCount = correctCount + incorrectCount;
  const reached = answeredCount + skippedCount;

  return Object.freeze({
    version: 1 as const,
    id: spec.id,
    startedAt: new Date(spec.endedAt.getTime() - clockMs).toISOString(),
    endedAt: spec.endedAt.toISOString(),
    elapsedMs: clockMs,
    endReason: reached === EIGHTY_QUESTION_COUNT ? ("completed" as const) : ("time-up" as const),
    settings: Object.freeze({ wrongPenalty, allowSkip: skippedCount > 0 }),
    answers: Object.freeze(answers),
    correctCount,
    incorrectCount,
    skippedCount,
    unreachedCount: EIGHTY_QUESTION_COUNT - reached,
    answeredCount,
    score: correctCount - incorrectCount * wrongPenalty,
    accuracy: answeredCount > 0 ? (correctCount / answeredCount) * 100 : 0,
    averageResponseTimeMs: answeredCount > 0 ? answeredTimeMs / answeredCount : null,
  });
}

/** Local noon on a day of June 2026, so tests behave the same in every time zone. */
function june(day: number, hour = 12, minute = 0): Date {
  return new Date(2026, 5, day, hour, minute);
}

/** One attempt per score, a day apart from 1 June, each with that many correct answers and nothing else. */
function attemptsWithScores(scores: readonly number[]): EightyAttempt[] {
  return scores.map((score, index) =>
    makeAttempt({ id: `a${String(index + 1).padStart(2, "0")}`, endedAt: june(index + 1), marks: "c".repeat(score) }),
  );
}

/** One attempt (a single correct answer) at each of the given local times. */
function attemptsAt(dates: readonly Date[]): EightyAttempt[] {
  return dates.map((endedAt, index) => makeAttempt({ id: `d${index}`, endedAt, marks: "c" }));
}

/** A few fixed reorderings of a list. */
function reorderings<T>(items: readonly T[]): T[][] {
  const reversed = [...items].reverse();
  const rotated = [...items.slice(2), ...items.slice(0, 2)];
  const interleaved = [
    ...items.filter((_, index) => index % 2 === 1),
    ...items.filter((_, index) => index % 2 === 0),
  ];
  return [reversed, rotated, interleaved];
}

function assertNear(actual: number | null, expected: number, message?: string): void {
  assert.ok(
    actual !== null && Math.abs(actual - expected) < 1e-9,
    message ?? `expected ${actual} to be about ${expected}`,
  );
}

function sumOf<T>(items: readonly T[], pick: (item: T) => number): number {
  return items.reduce((total, item) => total + pick(item), 0);
}

/* attemptSeries */

test("attemptSeries is empty for no attempts", () => {
  assert.deepEqual(attemptSeries([]), []);
});

test("attemptSeries copies an attempt's totals into a point", () => {
  const attempt = makeAttempt({
    id: "solo",
    endedAt: june(3),
    marks: "c".repeat(40) + "x".repeat(10) + "ss",
    times: 2000,
    wrongPenalty: 2,
  });

  assert.deepEqual(attemptSeries([attempt]), [
    {
      id: "solo",
      endedAt: attempt.endedAt,
      ordinal: 1,
      score: 20,
      correctCount: 40,
      incorrectCount: 10,
      skippedCount: 2,
      unreachedCount: 28,
      answeredCount: 50,
      accuracy: 80,
      averageResponseTimeMs: 2000,
      wrongPenalty: 2,
      unansweredPenalty: 0,
    },
  ]);
});

test("attemptSeries sorts oldest first and numbers from 1, whatever the input order", () => {
  const attempts = attemptsWithScores([10, 20, 30, 40, 50]);
  const expected = attemptSeries(attempts);

  assert.deepEqual(
    expected.map((point) => [point.ordinal, point.id, point.score]),
    [
      [1, "a01", 10],
      [2, "a02", 20],
      [3, "a03", 30],
      [4, "a04", 40],
      [5, "a05", 50],
    ],
  );
  for (const shuffled of reorderings(attempts)) {
    assert.deepEqual(attemptSeries(shuffled), expected);
  }
});

test("attemptSeries breaks endedAt ties by id", () => {
  const same = june(4);
  const b = makeAttempt({ id: "b", endedAt: same, marks: "cc" });
  const a = makeAttempt({ id: "a", endedAt: same, marks: "c" });
  const c = makeAttempt({ id: "c", endedAt: same, marks: "ccc" });

  for (const order of [[a, b, c], [c, b, a], [b, c, a]]) {
    assert.deepEqual(attemptSeries(order).map((point) => point.id), ["a", "b", "c"]);
  }
});

/* overviewStats */

test("overviewStats is all null and zero for no attempts", () => {
  assert.deepEqual(overviewStats([], { now: june(10) }), {
    attemptCount: 0,
    bestScore: null,
    bestAttemptId: null,
    latestScore: null,
    averageScore: null,
    recentAverageScore: null,
    previousAverageScore: null,
    recentWindow: 5,
    accuracy: null,
    averageAnswered: null,
    averageResponseTimeMs: null,
    totalAnswered: 0,
    totalCorrect: 0,
    totalPracticeMs: 0,
    practiceDays: 0,
    currentDayStreak: 0,
  });
  // The default `now` works too.
  assert.equal(overviewStats([]).attemptCount, 0);
});

test("overviewStats describes a single attempt", () => {
  const attempt = makeAttempt({
    id: "solo",
    endedAt: june(10, 9),
    marks: "c".repeat(40) + "x".repeat(10) + "ss",
    times: 2000,
    wrongPenalty: 2,
  });

  assert.deepEqual(overviewStats([attempt], { now: june(10, 15) }), {
    attemptCount: 1,
    bestScore: 20,
    bestAttemptId: "solo",
    latestScore: 20,
    averageScore: 20,
    recentAverageScore: 20,
    previousAverageScore: null,
    recentWindow: 5,
    accuracy: 80,
    averageAnswered: 50,
    averageResponseTimeMs: 2000,
    totalAnswered: 50,
    totalCorrect: 40,
    totalPracticeMs: 104000,
    practiceDays: 1,
    currentDayStreak: 1,
  });
});

test("overviewStats pools accuracy and response time over questions", () => {
  // 10 of 10 at 1 s, then 20 of 40 at 3 s. Means of the per-attempt figures would be 75% and 2000 ms.
  const quick = makeAttempt({ id: "quick", endedAt: june(1), marks: "c".repeat(10), times: 1000 });
  const slow = makeAttempt({ id: "slow", endedAt: june(2), marks: "cx".repeat(20), times: 3000 });
  const stats = overviewStats([slow, quick], { now: june(2) });

  assert.equal(stats.totalAnswered, 50);
  assert.equal(stats.totalCorrect, 30);
  assert.equal(stats.accuracy, 60);
  assert.equal(stats.averageResponseTimeMs, 2600);
  assert.equal(stats.averageAnswered, 25);
  assert.equal(stats.totalPracticeMs, 130000);
});

test("overviewStats leaves skipped questions out of the pooled response time", () => {
  const attempt = makeAttempt({ id: "skips", endedAt: june(1), marks: "ccss", times: [1000, 3000, 9000, 9000] });

  assert.equal(overviewStats([attempt], { now: june(1) }).averageResponseTimeMs, 2000);
});

test("overviewStats compares the recent window with the one before it", () => {
  const scoresUpTo = (count: number) => Array.from({ length: count }, (_, index) => (index + 1) * 5);
  const cases = [
    { count: 3, recent: 10, previous: null }, // 5 10 15
    { count: 5, recent: 15, previous: null }, // 5 … 25
    { count: 7, recent: 25, previous: 7.5 }, // 15 … 35, after 5 10
    { count: 12, recent: 50, previous: 25 }, // 40 … 60, after 15 … 35
  ];

  for (const { count, recent, previous } of cases) {
    const attempts = attemptsWithScores(scoresUpTo(count));
    for (const order of [attempts, ...reorderings(attempts)]) {
      const stats = overviewStats(order, { now: june(20) });
      assert.equal(stats.recentWindow, 5);
      assert.equal(stats.recentAverageScore, recent, `recent of ${count}`);
      assert.equal(stats.previousAverageScore, previous, `previous of ${count}`);
      assert.equal(stats.latestScore, count * 5);
    }
  }
});

test("overviewStats honours a custom recent window", () => {
  const attempts = attemptsWithScores([5, 10, 15]);
  const stats = overviewStats(attempts, { recentWindow: 2, now: june(20) });

  assert.equal(stats.recentWindow, 2);
  assert.equal(stats.recentAverageScore, 12.5);
  assert.equal(stats.previousAverageScore, 5);
  assert.equal(stats.averageScore, 10);
});

test("overviewStats rejects a recent window that is not a positive integer", () => {
  for (const recentWindow of [0, -1, 2.5, Number.NaN]) {
    assert.throws(() => overviewStats([], { recentWindow }), RangeError);
  }
});

test("overviewStats credits the best score to the earliest attempt that reached it", () => {
  const attempts = attemptsWithScores([30, 50, 40, 50, 20]);

  for (const order of [attempts, ...reorderings(attempts)]) {
    const stats = overviewStats(order, { now: june(20) });
    assert.equal(stats.bestScore, 50);
    assert.equal(stats.bestAttemptId, "a02");
    assert.equal(stats.latestScore, 20);
    assert.equal(stats.averageScore, 38);
  }
});

test("overviewStats keeps a negative best score", () => {
  const attempt = makeAttempt({ id: "rough", endedAt: june(1), marks: "xxx", wrongPenalty: 2 });
  const stats = overviewStats([attempt], { now: june(1) });

  assert.equal(stats.bestScore, -6);
  assert.equal(stats.latestScore, -6);
  assert.equal(stats.accuracy, 0);
});

test("overviewStats counts a streak that ends today", () => {
  const stats = overviewStats(attemptsAt([june(8), june(10), june(9)]), { now: june(10, 15) });

  assert.equal(stats.currentDayStreak, 3);
  assert.equal(stats.practiceDays, 3);
});

test("overviewStats keeps a streak alive when the last attempt was yesterday", () => {
  const stats = overviewStats(attemptsAt([june(9), june(8)]), { now: june(10, 15) });

  assert.equal(stats.currentDayStreak, 2);
  assert.equal(stats.practiceDays, 2);
});

test("overviewStats ends a streak after a missed day", () => {
  const stale = overviewStats(attemptsAt([june(8), june(7)]), { now: june(10, 15) });
  assert.equal(stale.currentDayStreak, 0);
  assert.equal(stale.practiceDays, 2);

  // 10 and 9 June count; the gap on the 8th cuts off the 7th.
  const broken = overviewStats(attemptsAt([june(10), june(9), june(7)]), { now: june(10, 15) });
  assert.equal(broken.currentDayStreak, 2);
  assert.equal(broken.practiceDays, 3);
});

test("overviewStats counts a day once however many attempts it holds", () => {
  const dates = [june(10, 8), june(10, 13), june(10, 14), june(9, 7), june(9, 22)];
  const stats = overviewStats(attemptsAt(dates), { now: june(10, 15) });

  assert.equal(stats.attemptCount, 5);
  assert.equal(stats.practiceDays, 2);
  assert.equal(stats.currentDayStreak, 2);
});

test("overviewStats uses local calendar days around midnight and month ends", () => {
  // 23:59 last night is yesterday; 00:00 this morning is today.
  const lateNight = overviewStats(attemptsAt([june(9, 23, 59)]), { now: june(10, 0, 1) });
  assert.equal(lateNight.currentDayStreak, 1);
  assert.equal(lateNight.practiceDays, 1);

  const bothSides = overviewStats(attemptsAt([june(9, 23, 59), june(10, 0, 0)]), { now: june(10, 0, 1) });
  assert.equal(bothSides.currentDayStreak, 2);
  assert.equal(bothSides.practiceDays, 2);

  const acrossMonths = overviewStats(
    attemptsAt([new Date(2026, 4, 30, 12), new Date(2026, 4, 31, 12), june(1, 12)]),
    { now: june(1, 18) },
  );
  assert.equal(acrossMonths.currentDayStreak, 3);

  // Covers the US and EU clock changes in March 2026 when run in those zones.
  const march = [7, 8, 9, 28, 29, 30].map((day) => new Date(2026, 2, day, 12));
  assert.equal(overviewStats(attemptsAt(march), { now: new Date(2026, 2, 9, 20) }).currentDayStreak, 3);
  assert.equal(overviewStats(attemptsAt(march), { now: new Date(2026, 2, 30, 20) }).currentDayStreak, 3);
});

/* skillBreakdown, operationBreakdown, kindBreakdown */

test("breakdowns list every group in canonical order with zeros when there is no data", () => {
  const skills = skillBreakdown([]);
  assert.deepEqual(skills.map((group) => group.key), [...EIGHTY_SKILLS]);
  assert.equal(skills.length, 12);
  assert.deepEqual(skills[0], {
    key: "integer-addition",
    label: "Integer addition",
    kind: "integer",
    operation: "addition",
    seen: 0,
    answered: 0,
    correct: 0,
    incorrect: 0,
    skipped: 0,
    accuracy: null,
    averageResponseTimeMs: null,
  });
  assert.deepEqual(
    skills.map((group) => `${group.kind}-${group.operation}`),
    skills.map((group) => group.key),
  );

  const operations = operationBreakdown([]);
  assert.deepEqual(
    operations.map((group) => [group.key, group.label]),
    [
      ["addition", "Addition"],
      ["subtraction", "Subtraction"],
      ["multiplication", "Multiplication"],
      ["division", "Division"],
    ],
  );

  const kinds = kindBreakdown([]);
  assert.deepEqual(
    kinds.map((group) => [group.key, group.label]),
    [
      ["integer", "Integers"],
      ["decimal", "Decimals"],
      ["fraction", "Fractions"],
    ],
  );

  for (const group of [...operations, ...kinds]) {
    assert.deepEqual(
      [group.seen, group.answered, group.correct, group.incorrect, group.skipped],
      [0, 0, 0, 0, 0],
    );
    assert.equal(group.accuracy, null);
    assert.equal(group.averageResponseTimeMs, null);
  }
});

test("breakdowns count skips as seen, ignore unreached questions, and time answered ones only", () => {
  const attempt = makeAttempt({
    id: "mixed",
    endedAt: june(1),
    marks: "cxsccc",
    times: [1000, 3000, 500, 4000, 2000, 5000],
    skills: [
      "integer-addition",
      "integer-addition",
      "decimal-multiplication",
      "fraction-division",
      "fraction-division",
      "decimal-addition",
      // Unreached from here on: must not count.
      "decimal-subtraction",
      "integer-addition",
    ],
  });
  const pick = <Key extends string>(groups: readonly GroupStats<Key>[], key: Key) => {
    const group = groups.find((candidate) => candidate.key === key);
    assert.ok(group, `missing group ${key}`);
    const { seen, answered, correct, incorrect, skipped, accuracy, averageResponseTimeMs } = group;
    return { seen, answered, correct, incorrect, skipped, accuracy, averageResponseTimeMs };
  };
  const none = {
    seen: 0,
    answered: 0,
    correct: 0,
    incorrect: 0,
    skipped: 0,
    accuracy: null,
    averageResponseTimeMs: null,
  };

  const skills = skillBreakdown([attempt]);
  assert.deepEqual(pick(skills, "integer-addition"), {
    seen: 2,
    answered: 2,
    correct: 1,
    incorrect: 1,
    skipped: 0,
    accuracy: 50,
    averageResponseTimeMs: 2000,
  });
  assert.deepEqual(pick(skills, "decimal-multiplication"), { ...none, seen: 1, skipped: 1 });
  assert.deepEqual(pick(skills, "fraction-division"), {
    seen: 2,
    answered: 2,
    correct: 2,
    incorrect: 0,
    skipped: 0,
    accuracy: 100,
    averageResponseTimeMs: 3000,
  });
  assert.deepEqual(pick(skills, "decimal-subtraction"), none);
  assert.deepEqual(pick(skills, "integer-multiplication"), none);

  const operations = operationBreakdown([attempt]);
  const addition = pick(operations, "addition");
  assert.deepEqual({ ...addition, accuracy: null }, {
    seen: 3,
    answered: 3,
    correct: 2,
    incorrect: 1,
    skipped: 0,
    accuracy: null,
    averageResponseTimeMs: 3000,
  });
  assertNear(addition.accuracy, 66.66666666666667);
  assert.deepEqual(pick(operations, "subtraction"), none);
  assert.deepEqual(pick(operations, "multiplication"), { ...none, seen: 1, skipped: 1 });
  assert.equal(pick(operations, "division").averageResponseTimeMs, 3000);

  const kinds = kindBreakdown([attempt]);
  assert.deepEqual(pick(kinds, "integer"), pick(skills, "integer-addition"));
  assert.deepEqual(pick(kinds, "decimal"), {
    seen: 2,
    answered: 1,
    correct: 1,
    incorrect: 0,
    skipped: 1,
    accuracy: 100,
    averageResponseTimeMs: 5000,
  });
  assert.deepEqual(pick(kinds, "fraction"), pick(skills, "fraction-division"));
});

test("skill, operation and kind breakdowns add up to the same grand totals", () => {
  const attempts = [
    makeAttempt({ id: "a", endedAt: june(1), marks: "c".repeat(30) + "x".repeat(10) + "s".repeat(5), times: 1000 }),
    makeAttempt({ id: "b", endedAt: june(2), marks: "cx".repeat(20) + "s", times: 2000 }),
    makeAttempt({ id: "c", endedAt: june(3), marks: "c".repeat(80), times: 3000 }),
  ];
  const overview = overviewStats(attempts, { now: june(3) });
  assert.equal(overview.averageResponseTimeMs, 2250);

  for (const order of [attempts, ...reorderings(attempts)]) {
    const breakdowns: readonly (readonly GroupStats[])[] = [
      skillBreakdown(order),
      operationBreakdown(order),
      kindBreakdown(order),
    ];
    for (const groups of breakdowns) {
      assert.equal(sumOf(groups, (group) => group.correct), 130);
      assert.equal(sumOf(groups, (group) => group.incorrect), 30);
      assert.equal(sumOf(groups, (group) => group.skipped), 6);
      assert.equal(sumOf(groups, (group) => group.answered), overview.totalAnswered);
      assert.equal(sumOf(groups, (group) => group.correct), overview.totalCorrect);
      assert.equal(sumOf(groups, (group) => group.seen), 166);
      for (const group of groups) {
        assert.equal(group.answered, group.correct + group.incorrect);
        assert.equal(group.seen, group.answered + group.skipped);
      }
      // 40 × 1000 + 40 × 2000 + 80 × 3000 ms across all answered questions.
      assertNear(
        sumOf(groups, (group) => (group.averageResponseTimeMs ?? 0) * group.answered),
        360000,
      );
    }
    assert.deepEqual(skillBreakdown(order), skillBreakdown(attempts));
    assert.deepEqual(operationBreakdown(order), operationBreakdown(attempts));
    assert.deepEqual(kindBreakdown(order), kindBreakdown(attempts));
  }
});

/* paceByBlock */

/** 25 reached: ten right at 1 s, ten half right at 2 s, three right at 4 s, two skips. */
function pacedAttempt(): EightyAttempt {
  return makeAttempt({
    id: "paced",
    endedAt: june(2),
    marks: "c".repeat(10) + "cx".repeat(5) + "ccc" + "ss",
    times: [...Array<number>(10).fill(1000), ...Array<number>(10).fill(2000), 4000, 4000, 4000, 500, 500],
  });
}

test("paceByBlock returns eight empty blocks for no attempts", () => {
  const blocks = paceByBlock([]);

  assert.deepEqual(
    blocks.map((block) => block.label),
    ["1–10", "11–20", "21–30", "31–40", "41–50", "51–60", "61–70", "71–80"],
  );
  assert.deepEqual(blocks[0], {
    label: "1–10",
    startIndex: 0,
    endIndex: 9,
    answered: 0,
    correct: 0,
    accuracy: null,
    averageResponseTimeMs: null,
    reachRate: 0,
  });
  assert.deepEqual([blocks[7].startIndex, blocks[7].endIndex], [70, 79]);
  for (const block of blocks) assert.equal(block.reachRate, 0);
});

test("paceByBlock splits one attempt at the block boundaries", () => {
  const blocks = paceByBlock([pacedAttempt()]);

  assert.deepEqual(blocks.slice(0, 4), [
    {
      label: "1–10",
      startIndex: 0,
      endIndex: 9,
      answered: 10,
      correct: 10,
      accuracy: 100,
      averageResponseTimeMs: 1000,
      reachRate: 1,
    },
    {
      label: "11–20",
      startIndex: 10,
      endIndex: 19,
      answered: 10,
      correct: 5,
      accuracy: 50,
      averageResponseTimeMs: 2000,
      reachRate: 1,
    },
    {
      // Three answered and two skipped out of ten.
      label: "21–30",
      startIndex: 20,
      endIndex: 29,
      answered: 3,
      correct: 3,
      accuracy: 100,
      averageResponseTimeMs: 4000,
      reachRate: 0.5,
    },
    {
      label: "31–40",
      startIndex: 30,
      endIndex: 39,
      answered: 0,
      correct: 0,
      accuracy: null,
      averageResponseTimeMs: null,
      reachRate: 0,
    },
  ]);
});

test("paceByBlock pools attempts and is independent of their order", () => {
  const short = makeAttempt({ id: "short", endedAt: june(1), marks: "x".repeat(10) + "cc", times: 3000 });
  const blocks = paceByBlock([pacedAttempt(), short]);

  assert.deepEqual(
    blocks.slice(0, 4).map((block) => [block.answered, block.correct, block.reachRate]),
    [
      [20, 10, 1],
      [12, 7, 0.6],
      [3, 3, 0.25],
      [0, 0, 0],
    ],
  );
  assert.equal(blocks[0].accuracy, 50);
  assert.equal(blocks[0].averageResponseTimeMs, 2000);
  assertNear(blocks[1].accuracy, (7 / 12) * 100);
  assertNear(blocks[1].averageResponseTimeMs, 26000 / 12);
  assert.deepEqual(paceByBlock([short, pacedAttempt()]), blocks);
});

test("paceByBlock ends with a short block when the size does not divide 80", () => {
  const full = makeAttempt({ id: "full", endedAt: june(1), marks: "c".repeat(80) });
  const blocks = paceByBlock([full], 30);

  assert.deepEqual(
    blocks.map((block) => [block.label, block.startIndex, block.endIndex, block.answered, block.reachRate]),
    [
      ["1–30", 0, 29, 30, 1],
      ["31–60", 30, 59, 30, 1],
      ["61–80", 60, 79, 20, 1],
    ],
  );

  const partial = paceByBlock([pacedAttempt()], 30);
  assertNear(partial[0].reachRate, 25 / 30);
  assert.equal(partial[0].answered, 23);
  assert.equal(partial[2].reachRate, 0);
});

test("paceByBlock handles one-question and oversized blocks", () => {
  assert.equal(paceByBlock([], 1).length, 80);
  assert.equal(paceByBlock([], 80).length, 1);

  const [whole, ...rest] = paceByBlock([pacedAttempt()], 100);
  assert.equal(rest.length, 0);
  assert.deepEqual([whole.label, whole.startIndex, whole.endIndex], ["1–80", 0, 79]);
  assert.equal(whole.answered, 23);
  assert.equal(whole.reachRate, 25 / 80);
});

test("paceByBlock rejects a block size that is not a positive integer", () => {
  for (const blockSize of [0, -10, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => paceByBlock([], blockSize), RangeError);
  }
});

/* responseTimeDistribution */

test("responseTimeDistribution returns the six fixed buckets for no attempts", () => {
  assert.deepEqual(responseTimeDistribution([]), [
    { label: "<2s", minMs: 0, maxMs: 2000, count: 0, correct: 0, incorrect: 0 },
    { label: "2–4s", minMs: 2000, maxMs: 4000, count: 0, correct: 0, incorrect: 0 },
    { label: "4–6s", minMs: 4000, maxMs: 6000, count: 0, correct: 0, incorrect: 0 },
    { label: "6–8s", minMs: 6000, maxMs: 8000, count: 0, correct: 0, incorrect: 0 },
    { label: "8–10s", minMs: 8000, maxMs: 10000, count: 0, correct: 0, incorrect: 0 },
    { label: "10s+", minMs: 10000, maxMs: null, count: 0, correct: 0, incorrect: 0 },
  ]);
});

test("responseTimeDistribution puts a time on a boundary in the higher bucket", () => {
  const attempt = makeAttempt({
    id: "edges",
    endedAt: june(1),
    // The skip at 3000 ms and the unreached tail are not counted.
    marks: "cxcxcxcxs",
    times: [0, 1999, 2000, 3999, 4000, 9999, 10000, 25000, 3000],
  });
  const buckets = responseTimeDistribution([attempt]);

  assert.deepEqual(
    buckets.map((bucket) => [bucket.label, bucket.count, bucket.correct, bucket.incorrect]),
    [
      ["<2s", 2, 1, 1],
      ["2–4s", 2, 1, 1],
      ["4–6s", 1, 1, 0],
      ["6–8s", 0, 0, 0],
      ["8–10s", 1, 0, 1],
      ["10s+", 2, 1, 1],
    ],
  );
});

test("responseTimeDistribution pools attempts and counts every answered question once", () => {
  const attempts = [
    makeAttempt({ id: "a", endedAt: june(1), marks: "c".repeat(30) + "x".repeat(10) + "s".repeat(5), times: 1500 }),
    makeAttempt({ id: "b", endedAt: june(2), marks: "cx".repeat(20) + "s", times: 7000 }),
    makeAttempt({ id: "c", endedAt: june(3), marks: "c".repeat(80), times: 5999 }),
  ];
  const buckets = responseTimeDistribution(attempts);

  assert.deepEqual(
    buckets.map((bucket) => [bucket.count, bucket.correct, bucket.incorrect]),
    [
      [40, 30, 10],
      [0, 0, 0],
      [80, 80, 0],
      [40, 20, 20],
      [0, 0, 0],
      [0, 0, 0],
    ],
  );
  assert.equal(sumOf(buckets, (bucket) => bucket.count), 160);
  for (const order of reorderings(attempts)) {
    assert.deepEqual(responseTimeDistribution(order), buckets);
  }
});

/* recentMisses */

test("recentMisses is empty when there is nothing wrong", () => {
  assert.deepEqual(recentMisses([]), []);
  assert.deepEqual(
    recentMisses([makeAttempt({ id: "clean", endedAt: june(1), marks: "ccss" })]),
    [],
  );
});

test("recentMisses lists wrong answers newest attempt first, in question order", () => {
  const older = makeAttempt({ id: "older", endedAt: june(1), marks: "xcx", times: [1500, 1000, 2500] });
  const newer = makeAttempt({ id: "newer", endedAt: june(2), marks: "cxsx", times: 1000 });
  const expected = [
    {
      attemptId: "newer",
      endedAt: newer.endedAt,
      questionNumber: 2,
      prompt: "Q2",
      skill: "integer-subtraction",
      correctAnswer: "11",
      chosenAnswer: "12",
      responseTimeMs: 1000,
    },
    {
      // Question 3 was skipped, so it is not a miss.
      attemptId: "newer",
      endedAt: newer.endedAt,
      questionNumber: 4,
      prompt: "Q4",
      skill: "integer-division",
      correctAnswer: "33",
      chosenAnswer: "30",
      responseTimeMs: 1000,
    },
    {
      attemptId: "older",
      endedAt: older.endedAt,
      questionNumber: 1,
      prompt: "Q1",
      skill: "integer-addition",
      correctAnswer: "0",
      chosenAnswer: "1",
      responseTimeMs: 1500,
    },
    {
      attemptId: "older",
      endedAt: older.endedAt,
      questionNumber: 3,
      prompt: "Q3",
      skill: "integer-multiplication",
      correctAnswer: "22",
      chosenAnswer: "23",
      responseTimeMs: 2500,
    },
  ];

  assert.deepEqual(recentMisses([older, newer]), expected);
  assert.deepEqual(recentMisses([newer, older]), expected);
});

test("recentMisses stops at the limit, 20 by default", () => {
  const older = makeAttempt({ id: "older", endedAt: june(1), marks: "x".repeat(15) });
  const newer = makeAttempt({ id: "newer", endedAt: june(2), marks: "x".repeat(15) });
  const label = (miss: { attemptId: string; questionNumber: number }) =>
    `${miss.attemptId}:${miss.questionNumber}`;
  const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

  assert.deepEqual(recentMisses([older, newer]).map(label), [
    ...numbers(15).map((n) => `newer:${n}`),
    ...numbers(5).map((n) => `older:${n}`),
  ]);
  assert.deepEqual(recentMisses([older, newer], 3).map(label), ["newer:1", "newer:2", "newer:3"]);
  assert.deepEqual(recentMisses([older, newer], 16).map(label).slice(-2), ["newer:15", "older:1"]);
  assert.deepEqual(recentMisses([older, newer], 0), []);
  assert.equal(recentMisses([older, newer], Number.POSITIVE_INFINITY).length, 30);
  assert.throws(() => recentMisses([older, newer], -1), RangeError);
  assert.throws(() => recentMisses([older, newer], Number.NaN), RangeError);
});

/* shared guarantees */

test("no function reorders or changes its input", () => {
  const attempts = Object.freeze([
    makeAttempt({ id: "late", endedAt: june(3), marks: "cxs" }),
    makeAttempt({ id: "early", endedAt: june(1), marks: "xxc" }),
    makeAttempt({ id: "middle", endedAt: june(2), marks: "ccc" }),
  ]);
  const before = JSON.stringify(attempts);

  // The fixtures are frozen, so a write would throw here.
  attemptSeries(attempts);
  overviewStats(attempts, { now: june(3) });
  skillBreakdown(attempts);
  operationBreakdown(attempts);
  kindBreakdown(attempts);
  paceByBlock(attempts);
  responseTimeDistribution(attempts);
  recentMisses(attempts);

  assert.equal(JSON.stringify(attempts), before);
  assert.deepEqual(attempts.map((attempt) => attempt.id), ["late", "early", "middle"]);
});
