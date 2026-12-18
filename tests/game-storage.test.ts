import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type DurationSeconds,
  type GameRun,
  type Problem,
} from "../app/game-domain.ts";
import {
  getCategory,
  getCategoryForSettings,
  getRunCategory,
  listLeaderboardCategories,
} from "../app/categories.ts";
import {
  clearRuns,
  loadRuns,
  loadRunsWithStatus,
  MAX_SAVED_RUNS,
  MAX_SAVED_RUNS_PER_DURATION,
  normalizeRuns,
  saveRun,
} from "../app/game-storage.ts";

const originalFetch = globalThis.fetch;

function installFetch(replacement: typeof fetch): void {
  globalThis.fetch = replacement;
}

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

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("loading an empty durable leaderboard returns an empty run list", async () => {
  installFetch(async (input, init) => {
    assert.equal(String(input), "/api/runs");
    assert.equal(init?.cache, "no-store");
    return Response.json({ runs: [] });
  });

  assert.deepEqual(await loadRuns(), []);
  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [],
    status: "empty",
    rejectedCount: 0,
  });
});

test("a completed run is posted to the durable leaderboard", async () => {
  const run = makeRun(1, 30, "round-trip");

  installFetch(async (input, init) => {
    assert.equal(String(input), "/api/runs");
    assert.equal(init?.method, "POST");
    assert.equal(
      (init?.headers as Record<string, string>)["content-type"],
      "application/json",
    );
    assert.deepEqual(JSON.parse(String(init?.body)), run);
    return Response.json({ ok: true }, { status: 201 });
  });

  assert.equal(await saveRun(run), true);
});

test("invalid runs are rejected before a network request", async () => {
  let requestCount = 0;
  installFetch(async () => {
    requestCount += 1;
    return Response.json({ ok: true });
  });
  const invalid = { ...makeRun(2), duration: 45 } as unknown as GameRun;

  assert.equal(await saveRun(invalid), false);
  assert.equal(requestCount, 0);
});

test("invalid server data is skipped safely", async () => {
  const valid = makeRun(3, 60, "valid-run");
  const invalid = { ...makeRun(4, 60, "invalid-run"), duration: 45 };
  installFetch(async () => Response.json({ runs: [invalid, valid, null] }));

  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [valid],
    status: "recovered",
    rejectedCount: 2,
  });
});

test("malformed responses and request failures are handled safely", async () => {
  installFetch(async () => Response.json({ values: [] }));
  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [],
    status: "corrupt",
    rejectedCount: 0,
  });

  installFetch(async () => {
    throw new Error("Network unavailable");
  });
  assert.deepEqual(await loadRunsWithStatus(), {
    runs: [],
    status: "unavailable",
    rejectedCount: 0,
  });
  assert.equal(await saveRun(makeRun(5)), false);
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

test("clearing all history sends an explicit delete-all request", async () => {
  installFetch(async (input, init) => {
    assert.equal(String(input), "/api/runs");
    assert.equal(init?.method, "DELETE");
    assert.deepEqual(JSON.parse(String(init?.body)), { all: true });
    return Response.json({ ok: true, deleted: 74 });
  });

  assert.equal(await clearRuns(), 74);
});

test("clearing one bracket sends its category and duration", async () => {
  installFetch(async (_input, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), {
      category: "times-tables",
      duration: 60,
    });
    return Response.json({ ok: true, deleted: 7 });
  });

  assert.equal(await clearRuns({ categoryId: "times-tables", duration: 60 }), 7);
});

test("a failed clear resolves to null", async () => {
  installFetch(async () => Response.json({ error: "nope" }, { status: 503 }));
  assert.equal(await clearRuns(), null);

  installFetch(async () => {
    throw new TypeError("offline");
  });
  assert.equal(await clearRuns({ categoryId: "classic", duration: 120 }), null);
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

test("each custom setup gets its own category, and its id round-trips", () => {
  const base = cloneDefaultSettings();
  const additionOnly = { ...base, operations: ["addition" as const] };
  const widerAddition = {
    ...additionOnly,
    ranges: { ...base.ranges, addition: { left: { min: 10, max: 999 }, right: { min: 10, max: 999 } } },
  };

  const category = getCategoryForSettings(additionOnly);
  assert.equal(category.label, "Addition");
  assert.equal(category.description, "2–100 + 2–100");
  assert.notEqual(category.id, getCategoryForSettings(widerAddition).id);
  // Unused multiplication ranges don't split an addition-only category.
  assert.equal(
    getCategoryForSettings({
      ...additionOnly,
      ranges: { ...additionOnly.ranges, multiplication: { left: { min: 3, max: 4 }, right: { min: 5, max: 6 } } },
    }).id,
    category.id,
  );
  assert.deepEqual(getCategory(category.id), category);
  assert.equal(getCategoryForSettings(base).id, "classic");
});

test("leaderboard lists every preset plus custom setups that have runs", () => {
  const classicRun = makeRun(1);
  const additionRun: GameRun = {
    ...makeRun(2, 120, "addition-only"),
    settings: { ...makeRun(2).settings, operations: ["addition"] },
  };
  const ids = listLeaderboardCategories([classicRun, additionRun]).map((c) => c.id);
  assert.deepEqual(ids.slice(0, 4), ["classic", "warm-up", "times-tables", "challenge"]);
  assert.equal(ids.length, 5);
  assert.equal(ids[4], getRunCategory(additionRun).id);
});
