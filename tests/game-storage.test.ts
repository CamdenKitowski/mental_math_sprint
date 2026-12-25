import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type DurationSeconds,
  type GameRun,
  type GameSettings,
  type Problem,
} from "../app/game-domain.ts";
import {
  getCategory,
  getCategoryForSettings,
  getRunCategory,
} from "../app/categories.ts";
import {
  clearRuns,
  loadMissedEntries,
  loadRun,
  loadRuns,
  loadRunsWithStatus,
  loadSprintRounds,
  MAX_SAVED_RUNS,
  MAX_SAVED_RUNS_PER_DURATION,
  normalizeRuns,
  saveRun,
} from "../app/game-storage.ts";
import { readAll, write } from "../app/local-db.ts";
import { removeBrowserDatabase, freshBrowserDatabaseEachTest } from "./browser-db.ts";

freshBrowserDatabaseEachTest();

function additionProblem(
  id: string,
  left: number,
  right: number,
): Problem {
  return {
    id,
    operation: "addition",
    left,
    right,
    operator: "+",
    answer: left + right,
    prompt: `${left} + ${right}`,
  };
}

function makeRun(
  index = 0,
  duration: DurationSeconds = 120,
  id = `run-${index}`,
  secondAnswer = "10",
): GameRun {
  const startedAtMs = Date.UTC(2026, 0, 1) + index * 60_000;
  const settings = { ...cloneDefaultSettings(), duration };
  const firstProblem = additionProblem(`${id}-problem-1`, 7, 5);
  const secondProblem = additionProblem(`${id}-problem-2`, 8, 3);
  const finalProblem = additionProblem(`${id}-problem-3`, 4, 4);

  const logs = [
    createAnswerLog(firstProblem, "12", {
      id: `${id}-answer-1`,
      problemStartedAtMs: startedAtMs,
      answeredAtMs: startedAtMs + 350,
    }),
    createAnswerLog(secondProblem, secondAnswer, {
      id: `${id}-answer-2`,
      problemStartedAtMs: startedAtMs + 350,
      answeredAtMs: startedAtMs + 800,
    }),
  ];

  return finalizeGameRun(settings, logs, {
    id,
    startedAtMs,
    endedAtMs: startedAtMs + duration * 1_000,
    finalProblem,
    finalProblemStartedAtMs: startedAtMs + 800,
    rng: () => 0.25,
  });
}

const timesTables: Partial<GameSettings> = {
  operations: ["multiplication", "division"],
  ranges: {
    addition: cloneDefaultSettings().ranges.addition,
    multiplication: { left: { min: 2, max: 12 }, right: { min: 2, max: 12 } },
  },
};

/** A one-answer round in any category; `answer` "5" is right, anything else a miss. */
function makeBracketRun(
  id: string,
  duration: DurationSeconds,
  settings: Partial<GameSettings> = {},
  answer = "5",
): GameRun {
  const startedAtMs = Date.UTC(2026, 0, 1);
  const problem = additionProblem(`${id}-p`, 2, 3);
  return finalizeGameRun(
    { ...cloneDefaultSettings(), duration, ...settings },
    [
      createAnswerLog(problem, answer, {
        id: `${id}-a`,
        problemStartedAtMs: startedAtMs,
        answeredAtMs: startedAtMs + 500,
      }),
    ],
    { id, startedAtMs, endedAtMs: startedAtMs + duration * 1000, rng: () => 0.5 },
  );
}

/** 63 stored rounds: two Classic, 60 one-minute Times tables and one two-minute. */
async function seed(): Promise<void> {
  const runs = [
    makeBracketRun("classic-60", 60),
    makeBracketRun("classic-120", 120),
    ...Array.from({ length: 60 }, (_, index) =>
      makeBracketRun(`times-60-${index}`, 60, timesTables),
    ),
    makeBracketRun("times-120", 120, timesTables),
  ];
  for (const run of runs) assert.equal(await saveRun(run), true);
}

async function storedIds(): Promise<string[]> {
  return (await readAll("runs")).map((record) => (record as { id: string }).id).sort();
}

test("a browser with nothing saved loads an empty run list", async () => {
  assert.deepEqual(await loadRuns(), []);
  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [],
    status: "empty",
    rejectedCount: 0,
  });
  assert.deepEqual(await loadMissedEntries(), []);
  assert.deepEqual(await loadSprintRounds(), []);
});

test("a completed run is saved in the browser and loads back unchanged", async () => {
  const run = makeRun(1, 30, "round-trip");

  assert.equal(await saveRun(run), true);
  assert.deepEqual(await loadRunsWithStatus(), { runs: [run], status: "ok", rejectedCount: 0 });
  assert.deepEqual(await loadRun("round-trip"), run);
});

test("saving a run again under the same id replaces it", async () => {
  assert.equal(await saveRun(makeRun(1, 30, "same-id")), true);
  const replacement = makeRun(2, 30, "same-id", "11");
  assert.equal(await saveRun(replacement), true);

  assert.deepEqual(await loadRuns(), [replacement]);
});

test("invalid runs are refused and store nothing", async () => {
  const invalid = { ...makeRun(2), duration: 45 } as unknown as GameRun;

  assert.equal(await saveRun(invalid), false);
  assert.deepEqual(await readAll("runs"), []);
});

test("invalid stored records are skipped safely", async () => {
  const valid = makeRun(3, 60, "valid-run");
  await saveRun(valid);
  await write("runs", { ...makeRun(4, 60, "invalid-run"), duration: 45 });
  await write("runs", { id: "not-a-run" });

  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [valid],
    status: "recovered",
    rejectedCount: 2,
  });
  assert.equal(await loadRun("invalid-run"), null);
  assert.equal(await loadRun("missing"), null);
  assert.equal(await loadRun(""), null);
});

test("rounds the leaderboard's cap leaves out are not reported as invalid", async () => {
  await seed();

  const loaded = await loadRunsWithStatus();
  assert.equal(loaded.status, "ok");
  assert.equal(loaded.rejectedCount, 0);
  assert.ok(loaded.runs.length < 63, "the leaderboard's own list stays capped");
  assert.equal((await storedIds()).length, 63);
});

test("a browser without IndexedDB is handled safely", async () => {
  removeBrowserDatabase();

  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [],
    status: "unavailable",
    rejectedCount: 0,
  });
  assert.equal(await saveRun(makeRun(5)), false);
  assert.equal(await loadRun("run-5"), null);
  assert.equal(await loadMissedEntries(), null);
  assert.equal(await loadSprintRounds(), null);
  assert.equal(await clearRuns(), null);
  assert.equal(await clearRuns({ categoryId: "classic", duration: 120 }), null);
});

test("clearing a bracket deletes every stored run in it, and nothing else", async () => {
  await seed();
  assert.equal(getRunCategory(makeBracketRun("check", 60, timesTables)).id, "times-tables");

  assert.equal(await clearRuns({ categoryId: "times-tables", duration: 60 }), 60);
  assert.deepEqual(await storedIds(), ["classic-120", "classic-60", "times-120"]);

  assert.equal(await clearRuns({ categoryId: "times-tables", duration: 60 }), 0);
  assert.equal((await storedIds()).length, 3);
});

test("clearing everything reports how many records were removed", async () => {
  await seed();
  await write("runs", { id: "not-a-run" });

  assert.equal(await clearRuns(), 64);
  assert.deepEqual(await readAll("runs"), []);
});

test("missed problems cover every stored round, beyond the leaderboard's cap", async () => {
  for (let index = 0; index < 60; index += 1) {
    await saveRun(makeBracketRun(`missed-${index}`, 60, {}, "6"));
  }
  await write("runs", { id: "not-a-run" });

  const missed = await loadMissedEntries();
  assert.equal(missed?.length, 60);
  assert.equal(missed?.[0].givenAnswer, "6");
  assert.equal(missed?.[0].categoryId, "classic");
});

test("the dashboard's rounds list every valid stored round, beyond the leaderboard's cap", async () => {
  await seed();
  const { logs, ...withoutLogs } = makeBracketRun("no-logs", 60);
  assert.equal(logs.length, 1);
  await write("runs", withoutLogs);
  await write("runs", { id: "not-a-run" });

  const rounds = await loadSprintRounds();
  assert.equal(rounds?.length, 63);
  assert.deepEqual(
    rounds?.find(({ id }) => id === "classic-60"),
    {
      id: "classic-60",
      endedAt: "2026-01-01T00:01:00.000Z",
      duration: 60,
      categoryId: "classic",
      score: 1,
      answered: 1,
      correct: 1,
      incorrect: 0,
      accuracy: 100,
      averageResponseTimeMs: 500,
      elapsedMs: 60_000,
      operations: { addition: { answered: 1, correct: 1, responseTimeMs: 500 } },
    },
  );
  // Newest first: the two-minute rounds ended a minute after the others.
  assert.deepEqual(rounds?.slice(0, 2).map(({ duration }) => duration), [120, 120]);
});

test("one round outside the leaderboard's list can be loaded with its log", async () => {
  await seed();

  assert.deepEqual(await loadRun("times-60-59"), makeBracketRun("times-60-59", 60, timesTables));
});

test("history is capped per duration while retaining best and recent runs", () => {
  const durations: DurationSeconds[] = [30, 60, 120, 300, 600];
  const runs = durations.flatMap((duration) => [
    makeRun(0, duration, `${duration}-old-best`, "11"),
    ...Array.from(
      { length: MAX_SAVED_RUNS_PER_DURATION + 2 },
      (_, offset) => {
        const recency = offset + 1;
        return makeRun(recency, duration, `${duration}-recent-${recency}`);
      },
    ),
  ]);

  const normalized = normalizeRuns(runs);

  assert.equal(normalized.rejectedCount, durations.length * 3);
  assert.equal(normalized.runs.length, MAX_SAVED_RUNS);
  assert.equal(
    new Set(normalized.runs.map((run) => run.id)).size,
    MAX_SAVED_RUNS,
  );

  for (const duration of durations) {
    const durationRuns = normalized.runs.filter(
      (run) => run.duration === duration,
    );
    const keptIds = new Set(durationRuns.map((run) => run.id));

    assert.equal(durationRuns.length, MAX_SAVED_RUNS_PER_DURATION);
    assert.equal(keptIds.has(`${duration}-old-best`), true);
    assert.equal(keptIds.has(`${duration}-recent-42`), true);
    assert.equal(keptIds.has(`${duration}-recent-23`), true);
    assert.equal(keptIds.has(`${duration}-recent-1`), false);
  }
});

test("each category keeps its best runs even when another category fills the cap", () => {
  const duration: DurationSeconds = 120;
  // Many high-scoring Classic runs, plus one low-scoring Times tables best.
  const classicRuns = Array.from(
    { length: MAX_SAVED_RUNS_PER_DURATION + 5 },
    (_, index) => makeRun(index + 1, duration, `classic-${index + 1}`, "11"),
  );
  const base = makeRun(0, duration, "times-best", "10");
  const timesTablesBest: GameRun = {
    ...base,
    settings: {
      ...base.settings,
      operations: ["multiplication", "division"],
      ranges: {
        ...base.settings.ranges,
        multiplication: { left: { min: 2, max: 12 }, right: { min: 2, max: 12 } },
      },
    },
  };
  assert.equal(getRunCategory(timesTablesBest).id, "times-tables");

  const keptIds = new Set(
    normalizeRuns([timesTablesBest, ...classicRuns]).runs.map((run) => run.id),
  );
  assert.equal(keptIds.has("times-best"), true);
});

test("custom setups are grouped by operations, whatever their number ranges", () => {
  const base = cloneDefaultSettings();
  const setup = (operations: GameSettings["operations"], min: number) => ({
    operations,
    ranges: {
      addition: { left: { min, max: 12 }, right: { min, max: 12 } },
      multiplication: { left: { min, max: 12 }, right: { min, max: 12 } },
    },
  });

  const category = getCategoryForSettings(setup(["multiplication", "division"], 3));
  assert.equal(category.id, "custom:multiplication,division");
  assert.equal(category.label, "Multiply & divide");
  assert.deepEqual(getCategoryForSettings(setup(["division", "multiplication"], 6)), category);
  assert.deepEqual(getCategory(category.id), category);
  assert.notEqual(getCategoryForSettings(setup(["multiplication"], 3)).id, category.id);

  // Presets keep their own categories.
  assert.equal(getCategoryForSettings(setup(["multiplication", "division"], 2)).id, "times-tables");
  assert.equal(getCategoryForSettings(base).id, "classic");
});

test("older category ids that include ranges resolve to the grouped category", () => {
  const old = "custom:multiplication,division:multiplication=3_12,3_12";
  assert.equal(getCategory(old).id, "custom:multiplication,division");
  assert.equal(getCategory(`missed:${old}`).id, "missed:custom:multiplication,division");
  assert.equal(getCategory("custom:").id, "custom");
});
