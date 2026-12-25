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
import {
  handleEightyRequest,
  MAX_EIGHTY_REQUEST_LENGTH,
} from "../worker/eighty-api.ts";

type Row = { id: string; ended_at: string; score: number; payload: string };

/** In-memory stand-in for the D1 binding, covering the queries the handler runs. */
class FakeD1 {
  rows: Row[] = [];

  // Arrow functions throughout, so every statement method sees this FakeD1.
  prepare = (sql: string) => {
    let values: unknown[] = [];
    const statement = {
      bind: (...bound: unknown[]) => {
        values = bound;
        return statement;
      },
      all: async <T>() => {
        if (sql === "SELECT payload FROM eighty_attempts ORDER BY ended_at DESC") {
          const newestFirst = [...this.rows].sort((a, b) =>
            a.ended_at < b.ended_at ? 1 : a.ended_at > b.ended_at ? -1 : 0,
          );
          return { results: newestFirst.map(({ payload }) => ({ payload })) as T[] };
        }
        throw new Error(`Unexpected all(): ${sql}`);
      },
      first: async <T>() => {
        if (sql === "SELECT COUNT(*) AS total FROM eighty_attempts") {
          return { total: this.rows.length } as T;
        }
        throw new Error(`Unexpected first(): ${sql}`);
      },
      run: async () => {
        if (sql.startsWith("CREATE TABLE IF NOT EXISTS eighty_attempts")) return {};
        if (sql.startsWith("CREATE INDEX IF NOT EXISTS idx_eighty_attempts_ended_at")) {
          return {};
        }
        if (sql.startsWith("INSERT INTO eighty_attempts")) {
          assert.match(sql, /ON CONFLICT\(id\) DO UPDATE/);
          const [id, ended_at, score, payload] = values as [string, string, number, string];
          this.rows = [
            ...this.rows.filter((row) => row.id !== id),
            { id, ended_at, score, payload },
          ];
          return {};
        }
        if (sql === "DELETE FROM eighty_attempts") {
          this.rows = [];
          return {};
        }
        throw new Error(`Unexpected run(): ${sql}`);
      },
    };
    return statement;
  };

  batch = async (statements: { run(): Promise<unknown> }[]) => {
    for (const statement of statements) await statement.run();
  };
}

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

function rowFor(attempt: EightyAttempt): Row {
  return {
    id: attempt.id,
    ended_at: attempt.endedAt,
    score: attempt.score,
    payload: JSON.stringify(attempt),
  };
}

function call(db: FakeD1, method: string, body?: unknown): Promise<Response> {
  return handleEightyRequest(
    new Request("http://localhost/api/eighty", {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body:
        body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    db,
  );
}

async function storedAttempts(db: FakeD1): Promise<EightyAttempt[]> {
  const response = await call(db, "GET");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = (await response.json()) as { attempts: EightyAttempt[] };
  return payload.attempts;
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

test("a posted attempt comes back unchanged from GET", async () => {
  const db = new FakeD1();
  const attempt = makeAttempt("round-trip");

  const response = await call(db, "POST", attempt);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(
    db.rows.map(({ id, ended_at, score }) => ({ id, ended_at, score })),
    [{ id: "round-trip", ended_at: attempt.endedAt, score: attempt.score }],
  );

  assert.deepEqual(await storedAttempts(db), [JSON.parse(JSON.stringify(attempt))]);
});

test("GET lists attempts newest first and skips a corrupt row", async () => {
  const db = new FakeD1();
  db.rows = [
    rowFor(makeAttempt("oldest", 0)),
    rowFor(makeAttempt("newest", 2)),
    { id: "broken", ended_at: "2026-01-05T00:00:00.000Z", score: 0, payload: "not json" },
    { id: "not-an-attempt", ended_at: "2026-01-06T00:00:00.000Z", score: 0, payload: "{}" },
    rowFor(makeAttempt("middle", 1)),
  ];

  const attempts = await storedAttempts(db);
  assert.deepEqual(attempts.map((attempt) => attempt.id), ["newest", "middle", "oldest"]);
});

test("GET on an empty database returns an empty list", async () => {
  assert.deepEqual(await storedAttempts(new FakeD1()), []);
});

test("posting the same id again replaces the stored attempt", async () => {
  const db = new FakeD1();
  const first = makeAttempt("same-id", 0, 6);
  const second = makeAttempt("same-id", 1, 30);
  assert.notEqual(first.score, second.score);

  assert.equal((await call(db, "POST", first)).status, 201);
  assert.equal((await call(db, "POST", second)).status, 201);

  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].score, second.score);
  const attempts = await storedAttempts(db);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].endedAt, second.endedAt);
});

test("invalid, non-attempt, and tampered payloads are refused and store nothing", async () => {
  const attempt = makeAttempt("tampered");
  const bodies: [string, unknown][] = [
    ["invalid JSON", "{ not json"],
    ["empty object", {}],
    ["array", [attempt]],
    ["null", "null"],
    ["score changed", { ...attempt, score: attempt.score + 1 }],
    ["answers dropped", { ...attempt, answers: attempt.answers.slice(0, 79) }],
    ["missing id", { ...attempt, id: "" }],
  ];

  for (const [label, body] of bodies) {
    const db = new FakeD1();
    const response = await call(db, "POST", body);
    assert.equal(response.status, 400, label);
    assert.equal(db.rows.length, 0, label);
  }
});

test("an oversize body is refused before it is parsed", async () => {
  const db = new FakeD1();
  const response = await call(db, "POST", "x".repeat(MAX_EIGHTY_REQUEST_LENGTH + 1));
  assert.equal(response.status, 413);
  assert.equal(db.rows.length, 0);

  // A real attempt sits well inside the limit.
  assert.ok(JSON.stringify(makeAttempt("size", 0, 80)).length < MAX_EIGHTY_REQUEST_LENGTH / 2);
});

test("DELETE { all: true } reports the count and empties the table", async () => {
  const db = new FakeD1();
  db.rows = [0, 1, 2].map((index) => rowFor(makeAttempt(`attempt-${index}`, index)));

  const response = await call(db, "DELETE", { all: true });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deleted: 3 });
  assert.equal(db.rows.length, 0);
});

test("malformed delete requests are refused and delete nothing", async () => {
  for (const body of [
    {},
    [],
    "x",
    "true",
    "null",
    { all: "true" },
    { all: 1 },
    { all: false },
    [{ all: true }],
    { all: true, category: "classic" },
  ]) {
    const db = new FakeD1();
    db.rows = [rowFor(makeAttempt("kept"))];
    const response = await call(db, "DELETE", body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(db.rows.length, 1, JSON.stringify(body));
  }
});

test("other methods are 405 with an Allow header", async () => {
  const db = new FakeD1();
  db.rows = [rowFor(makeAttempt("kept"))];
  for (const method of ["PUT", "PATCH"]) {
    const response = await call(db, method, {});
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "GET, POST, DELETE");
  }
  assert.equal(db.rows.length, 1);
});

/* ---------------------------- app/eighty/storage.ts ---------------------------- */

const originalFetch = globalThis.fetch;
const globals = globalThis as { window?: unknown };
const originalWindow = globals.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) delete globals.window;
  else globals.window = originalWindow;
});

type FetchCall = { url: string; init: RequestInit | undefined };

/** Replaces global fetch and records each call. */
function installFetch(respond: (call: FetchCall) => Response | Promise<Response>): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const made = { url: String(input), init };
    calls.push(made);
    return respond(made);
  }) as typeof fetch;
  return calls;
}

/** Routes the browser wrappers straight into the worker handler. */
function installWorkerFetch(db: FakeD1): FetchCall[] {
  return installFetch(({ url, init }) =>
    handleEightyRequest(new Request(new URL(url, "http://localhost"), init), db),
  );
}

test("loadAttempts returns the server's list, validated and newest first", async () => {
  const older = makeAttempt("older", 0);
  const newer = makeAttempt("newer", 1);
  const calls = installFetch(() =>
    Response.json({ attempts: [older, { id: "junk" }, newer, older] }),
  );

  const result = await loadAttempts();
  assert.equal(result.status, "ok");
  assert.deepEqual(result.attempts.map((attempt) => attempt.id), ["newer", "older"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/eighty");
  assert.equal(calls[0].init?.method ?? "GET", "GET");
});

test("loadAttempts reports an empty history as ok", async () => {
  installFetch(() => Response.json({ attempts: [] }));
  assert.deepEqual(await loadAttempts(), { attempts: [], status: "ok" });
});

test("loadAttempts resolves to unavailable on a failed, thrown, or malformed response", async () => {
  const unavailable = { attempts: [], status: "unavailable" };

  installFetch(() => Response.json({ error: "down" }, { status: 503 }));
  assert.deepEqual(await loadAttempts(), unavailable);

  installFetch(() => {
    throw new TypeError("network down");
  });
  assert.deepEqual(await loadAttempts(), unavailable);

  installFetch(() => new Response("<html>not json</html>"));
  assert.deepEqual(await loadAttempts(), unavailable);

  for (const body of [{}, { attempts: "none" }, [], null]) {
    installFetch(() => Response.json(body));
    assert.deepEqual(await loadAttempts(), unavailable, JSON.stringify(body));
  }
});

test("saveAttempt refuses an invalid attempt without calling fetch", async () => {
  const calls = installFetch(() => Response.json({ ok: true }, { status: 201 }));
  const attempt = makeAttempt("invalid");

  assert.equal(await saveAttempt({ ...attempt, score: attempt.score + 1 }), false);
  assert.equal(await saveAttempt({} as EightyAttempt), false);
  assert.equal(calls.length, 0);
});

test("saveAttempt resolves to whether the server accepted it", async () => {
  const attempt = makeAttempt("saved");

  const calls = installFetch(() => Response.json({ ok: true }, { status: 201 }));
  assert.equal(await saveAttempt(attempt), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/eighty");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), JSON.parse(JSON.stringify(attempt)));

  installFetch(() => Response.json({ error: "down" }, { status: 503 }));
  assert.equal(await saveAttempt(attempt), false);

  installFetch(() => {
    throw new TypeError("network down");
  });
  assert.equal(await saveAttempt(attempt), false);
});

test("clearAttempts resolves to the deleted count, or null on failure", async () => {
  const calls = installFetch(() => Response.json({ ok: true, deleted: 7 }));
  assert.equal(await clearAttempts(), 7);
  assert.equal(calls[0].init?.method, "DELETE");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { all: true });

  installFetch(() => Response.json({ error: "down" }, { status: 503 }));
  assert.equal(await clearAttempts(), null);

  installFetch(() => {
    throw new TypeError("network down");
  });
  assert.equal(await clearAttempts(), null);
});

test("the browser wrappers and the worker handler agree end to end", async () => {
  const db = new FakeD1();
  installWorkerFetch(db);
  const first = makeAttempt("first", 0);
  const second = makeAttempt("second", 1);

  assert.equal(await saveAttempt(first), true);
  assert.equal(await saveAttempt(second), true);

  const loaded = await loadAttempts();
  assert.equal(loaded.status, "ok");
  assert.deepEqual(loaded.attempts, JSON.parse(JSON.stringify([second, first])));

  assert.equal(await clearAttempts(), 2);
  assert.deepEqual(await loadAttempts(), { attempts: [], status: "ok" });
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
