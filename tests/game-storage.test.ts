import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type DurationSeconds,
  type GameRun,
  type Problem,
} from "../app/game-domain.ts";
import {
  clearRuns,
  loadRuns,
  loadRunsWithStatus,
  MAX_SAVED_RUNS,
  MAX_SAVED_RUNS_PER_DURATION,
  RUNS_STORAGE_KEY,
  saveRun,
} from "../app/game-storage.ts";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class WriteFailureStorage extends MemoryStorage {
  override removeItem(): void {
    throw new Error("Storage access denied");
  }

  override setItem(): void {
    throw new Error("Quota exceeded");
  }
}

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "window",
);

function installWindow(value: object): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value,
  });
}

function installStorage(storage: Storage): void {
  installWindow({ localStorage: storage });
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

beforeEach(() => {
  installStorage(new MemoryStorage());
});

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, "window", originalWindowDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("loading empty storage returns an empty run list", () => {
  assert.deepEqual(loadRuns(), []);
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [],
    status: "empty",
    rejectedCount: 0,
  });
});

test("a completed run round-trips with its duration and complete problem log", () => {
  const run = makeRun(1, 30, "round-trip");

  assert.equal(saveRun(run), true);

  const loaded = loadRuns();
  assert.deepEqual(loaded, [run]);
  assert.equal(loaded[0].duration, 30);
  assert.equal(loaded[0].settings.duration, 30);
  assert.deepEqual(
    loaded[0].logs.map((log) => ({
      prompt: log.problem.prompt,
      userAnswer: log.userAnswer,
      status: log.status,
      responseTimeMs: log.responseTimeMs,
    })),
    [
      {
        prompt: "7 + 5",
        userAnswer: 12,
        status: "correct",
        responseTimeMs: 350,
      },
      {
        prompt: "8 + 3",
        userAnswer: 10,
        status: "incorrect",
        responseTimeMs: 450,
      },
      {
        prompt: "4 + 4",
        userAnswer: null,
        status: "unanswered",
        responseTimeMs: 29_200,
      },
    ],
  );
});

test("malformed JSON falls back safely to an empty history", () => {
  window.localStorage.setItem(RUNS_STORAGE_KEY, "{not valid JSON");

  assert.deepEqual(loadRuns(), []);
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [],
    status: "corrupt",
    rejectedCount: 0,
  });
});

test("valid runs are salvaged when stored alongside invalid entries", () => {
  const valid = makeRun(2, 60, "valid-run");
  const invalid = { ...makeRun(3, 60, "invalid-run"), duration: 45 };
  window.localStorage.setItem(
    RUNS_STORAGE_KEY,
    JSON.stringify({ version: 1, runs: [invalid, valid, null] }),
  );

  assert.deepEqual(loadRunsWithStatus(), {
    runs: [valid],
    status: "recovered",
    rejectedCount: 2,
  });
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [valid],
    status: "ok",
    rejectedCount: 0,
  });
});

test("legacy bare-array history is migrated to the versioned envelope", () => {
  const legacyRun = makeRun(12, 30, "legacy-run");
  window.localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify([legacyRun]));

  assert.deepEqual(loadRunsWithStatus(), {
    runs: [legacyRun],
    status: "recovered",
    rejectedCount: 0,
  });
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [legacyRun],
    status: "ok",
    rejectedCount: 0,
  });
});

test("duplicate run IDs retain the newer valid copy", () => {
  const older = makeRun(1, 120, "duplicate-id");
  const newer = makeRun(2, 120, "duplicate-id");
  window.localStorage.setItem(
    RUNS_STORAGE_KEY,
    JSON.stringify({ version: 1, runs: [older, newer] }),
  );

  const loaded = loadRunsWithStatus();

  assert.equal(loaded.status, "recovered");
  assert.equal(loaded.rejectedCount, 1);
  assert.deepEqual(loaded.runs, [newer]);
});

test("history is capped per duration while retaining best and recent runs", () => {
  const durations: DurationSeconds[] = [30, 60, 120, 300, 600];
  const runs = durations.flatMap((duration) => [
    makeRun(0, duration, `${duration}-old-best`, "11"),
    ...Array.from(
      { length: MAX_SAVED_RUNS_PER_DURATION + 2 },
      (_, offset) => {
        const recency = offset + 1;
        return makeRun(
          recency,
          duration,
          `${duration}-recent-${recency}`,
        );
      },
    ),
  ]);
  window.localStorage.setItem(
    RUNS_STORAGE_KEY,
    JSON.stringify({ version: 1, runs }),
  );

  const loaded = loadRunsWithStatus();

  assert.equal(loaded.status, "recovered");
  assert.equal(loaded.rejectedCount, durations.length * 3);
  assert.equal(loaded.runs.length, MAX_SAVED_RUNS);
  assert.equal(new Set(loaded.runs.map((run) => run.id)).size, MAX_SAVED_RUNS);

  for (const duration of durations) {
    const durationRuns = loaded.runs.filter(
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

test("runs with semantically tampered problems are rejected", () => {
  const valid = makeRun(6, 120, "valid-problem");
  const tamperedProblem = {
    ...makeRun(7, 120, "tampered-problem"),
    logs: makeRun(7, 120, "tampered-problem").logs.map((log, index) =>
      index === 0
        ? { ...log, problem: { ...log.problem, answer: 999 } }
        : log,
    ),
  };

  assert.equal(saveRun(tamperedProblem), false);

  window.localStorage.setItem(
    RUNS_STORAGE_KEY,
    JSON.stringify({ version: 1, runs: [tamperedProblem, valid] }),
  );
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [valid],
    status: "recovered",
    rejectedCount: 1,
  });
});

test("runs with domain-invalid settings are rejected", () => {
  const valid = makeRun(8, 300, "valid-settings");
  const source = makeRun(9, 300, "invalid-settings");
  const invalidSettings = {
    ...source,
    settings: {
      ...source.settings,
      ranges: {
        ...source.settings.ranges,
        multiplication: {
          ...source.settings.ranges.multiplication,
          left: { min: 0, max: 0 },
        },
      },
    },
  };

  assert.equal(saveRun(invalidSettings), false);

  window.localStorage.setItem(
    RUNS_STORAGE_KEY,
    JSON.stringify({ version: 1, runs: [invalidSettings, valid] }),
  );
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [valid],
    status: "recovered",
    rejectedCount: 1,
  });
});

test("quota and removal failures return false instead of throwing", () => {
  installStorage(new WriteFailureStorage());

  assert.equal(saveRun(makeRun(4)), false);
  assert.equal(clearRuns(), false);
});

test("security errors while accessing localStorage are handled safely", () => {
  const inaccessibleWindow = Object.defineProperty({}, "localStorage", {
    get() {
      throw new Error("Security error");
    },
  });
  installWindow(inaccessibleWindow);

  assert.equal(saveRun(makeRun(5)), false);
  assert.equal(clearRuns(), false);
  assert.deepEqual(loadRunsWithStatus(), {
    runs: [],
    status: "unavailable",
    rejectedCount: 0,
  });
});
