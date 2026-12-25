import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  createAnswer,
  finalizeAttempt,
  generateQuiz,
  isEightyAttempt,
} from "../app/eighty/domain.ts";
import {
  clearAttempts,
  loadAttempts,
  loadEightySettings,
  saveAttempt,
  saveEightySettings,
} from "../app/eighty/storage.ts";
import {
  DEFAULT_EIGHTY_SETTINGS,
  EIGHTY_DURATION_MS,
  type EightyAttempt,
} from "../app/eighty/types.ts";
import { readAll, write } from "../app/local-db.ts";
import { removeBrowserDatabase, freshBrowserDatabaseEachTest } from "./browser-db.ts";

freshBrowserDatabaseEachTest();

/** Small deterministic generator so attempts are reproducible. */
function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A timed-out attempt: `answered` questions picked at 3 s each (every third
 * one wrong), the rest unreached. `index` spaces attempts a day apart.
 */
function makeAttempt(id: string, index = 0, answered = 12): EightyAttempt {
  const startedAtMs = Date.UTC(2026, 0, 1 + index, 12);
  const questions = generateQuiz({ rng: seededRng(index + 1), now: () => startedAtMs });
  const answers = questions.slice(0, answered).map((question, position) => {
    const selectedIndex =
      position % 3 === 2
        ? (question.correctIndex + 1) % question.options.length
        : question.correctIndex;
    return createAnswer(question, selectedIndex, {
      attemptStartedAtMs: startedAtMs,
      questionStartedAtMs: startedAtMs + position * 3000,
      answeredAtMs: startedAtMs + (position + 1) * 3000,
    });
  });
  return finalizeAttempt(questions, answers, {
    settings: DEFAULT_EIGHTY_SETTINGS,
    startedAtMs,
    endedAtMs: startedAtMs + EIGHTY_DURATION_MS,
    id,
    rng: seededRng(1000 + index),
  });
}

test("the helper builds attempts the domain accepts", () => {
  const attempt = makeAttempt("valid");
  assert.equal(isEightyAttempt(attempt), true);
  assert.equal(attempt.id, "valid");
  assert.equal(attempt.answers.length, 80);
  assert.equal(attempt.correctCount, 8);
  assert.equal(attempt.incorrectCount, 4);
  assert.equal(attempt.unreachedCount, 68);
});

/* ------------------------------- saved attempts ------------------------------- */

test("a saved attempt loads back unchanged", async () => {
  const attempt = makeAttempt("round-trip");

  assert.equal(await saveAttempt(attempt), true);
  assert.deepEqual(await loadAttempts(), { attempts: [attempt], status: "ok" });
});

test("loadAttempts lists attempts newest first and skips invalid records", async () => {
  for (const attempt of [makeAttempt("oldest", 0), makeAttempt("newest", 2)]) {
    assert.equal(await saveAttempt(attempt), true);
  }
  await write("eightyAttempts", { id: "not-an-attempt" });
  const tampered = makeAttempt("tampered", 3);
  await write("eightyAttempts", { ...tampered, score: tampered.score + 1 });
  assert.equal(await saveAttempt(makeAttempt("middle", 1)), true);

  const result = await loadAttempts();
  assert.equal(result.status, "ok");
  assert.deepEqual(result.attempts.map((attempt) => attempt.id), ["newest", "middle", "oldest"]);
});

test("loadAttempts reports an empty history as ok", async () => {
  assert.deepEqual(await loadAttempts(), { attempts: [], status: "ok" });
});

test("saving the same id again replaces the stored attempt", async () => {
  const first = makeAttempt("same-id", 0, 6);
  const second = makeAttempt("same-id", 1, 30);
  assert.notEqual(first.score, second.score);

  assert.equal(await saveAttempt(first), true);
  assert.equal(await saveAttempt(second), true);

  assert.deepEqual((await loadAttempts()).attempts, [second]);
});

test("invalid and tampered attempts are refused and store nothing", async () => {
  const attempt = makeAttempt("tampered");
  const values: [string, unknown][] = [
    ["empty object", {}],
    ["array", [attempt]],
    ["null", null],
    ["score changed", { ...attempt, score: attempt.score + 1 }],
    ["answers dropped", { ...attempt, answers: attempt.answers.slice(0, 79) }],
    ["missing id", { ...attempt, id: "" }],
  ];

  for (const [label, value] of values) {
    assert.equal(await saveAttempt(value as EightyAttempt), false, label);
  }
  assert.deepEqual(await readAll("eightyAttempts"), []);
});

test("clearAttempts reports the count and empties the history", async () => {
  for (const index of [0, 1, 2]) await saveAttempt(makeAttempt(`attempt-${index}`, index));

  assert.equal(await clearAttempts(), 3);
  assert.deepEqual(await loadAttempts(), { attempts: [], status: "ok" });
  assert.equal(await clearAttempts(), 0);
});

test("attempts and sprint rounds are kept apart", async () => {
  await saveAttempt(makeAttempt("kept"));
  await write("runs", { id: "a-round" });

  assert.equal(await clearAttempts(), 1);
  assert.equal((await readAll("runs")).length, 1);
});

test("a browser without IndexedDB is handled safely", async () => {
  removeBrowserDatabase();

  assert.deepEqual(await loadAttempts(), { attempts: [], status: "unavailable" });
  assert.equal(await saveAttempt(makeAttempt("unsaved")), false);
  assert.equal(await clearAttempts(), null);
});

/* ---------------------------------- settings ---------------------------------- */

const globals = globalThis as { window?: unknown };
const originalWindow = globals.window;

afterEach(() => {
  if (originalWindow === undefined) delete globals.window;
  else globals.window = originalWindow;
});

function installLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  globals.window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  };
  return store;
}

const SETTINGS_KEY = "arithmetic-sprint:eighty-settings";

test("settings fall back to the defaults when there is no window", () => {
  delete globals.window;
  assert.deepEqual(loadEightySettings(), DEFAULT_EIGHTY_SETTINGS);
  assert.doesNotThrow(() => saveEightySettings({ wrongPenalty: 2, allowSkip: true }));
});

test("settings round-trip through localStorage", () => {
  const store = installLocalStorage();
  assert.deepEqual(loadEightySettings(), DEFAULT_EIGHTY_SETTINGS);

  saveEightySettings({ wrongPenalty: 2, allowSkip: false });
  assert.deepEqual([...store.keys()], [SETTINGS_KEY]);
  assert.deepEqual(loadEightySettings(), { wrongPenalty: 2, allowSkip: false });
});

test("a skipping choice stored by an older version is dropped", () => {
  installLocalStorage({ [SETTINGS_KEY]: JSON.stringify({ wrongPenalty: 2, allowSkip: true }) });
  assert.deepEqual(loadEightySettings(), { wrongPenalty: 2, allowSkip: false });
});

test("stored settings of the wrong shape are ignored", () => {
  for (const raw of [
    "not json",
    "null",
    "[]",
    JSON.stringify({ wrongPenalty: 3, allowSkip: true }),
    JSON.stringify({ wrongPenalty: "1", allowSkip: true }),
    JSON.stringify({ allowSkip: true }),
  ]) {
    installLocalStorage({ [SETTINGS_KEY]: raw });
    assert.deepEqual(loadEightySettings(), DEFAULT_EIGHTY_SETTINGS, raw);
  }
});

test("storage errors while reading or saving settings are swallowed", () => {
  globals.window = {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    },
  };
  assert.deepEqual(loadEightySettings(), DEFAULT_EIGHTY_SETTINGS);
  assert.doesNotThrow(() => saveEightySettings({ wrongPenalty: 2, allowSkip: false }));
});
