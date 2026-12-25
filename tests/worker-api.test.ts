import assert from "node:assert/strict";
import test from "node:test";

import { getRunCategory } from "../app/categories.ts";
import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type DurationSeconds,
  type GameRun,
  type GameSettings,
} from "../app/game-domain.ts";

type Row = { id: string; duration: number; payload: string };

/** In-memory stand-in for the D1 binding, covering the queries the worker runs. */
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
      all: async () => {
        if (sql.startsWith("SELECT payload FROM game_runs")) {
          return { results: this.rows.map(({ payload }) => ({ payload })) };
        }
        if (sql.startsWith("SELECT id, payload FROM game_runs WHERE duration = ?")) {
          return { results: this.rows.filter((row) => row.duration === values[0]) };
        }
        throw new Error(`Unexpected all(): ${sql}`);
      },
      first: async () => {
        if (sql === "SELECT payload FROM game_runs WHERE id = ?") {
          const row = this.rows.find(({ id }) => id === values[0]);
          return row ? { payload: row.payload } : null;
        }
        if (sql.startsWith("SELECT COUNT(*)")) return { total: this.rows.length };
        throw new Error(`Unexpected first(): ${sql}`);
      },
      run: async () => {
        if (sql.startsWith("CREATE")) return {};
        if (sql === "DELETE FROM game_runs") {
          this.rows = [];
          return {};
        }
        if (sql.startsWith("DELETE FROM game_runs WHERE id IN")) {
          this.rows = this.rows.filter((row) => !values.includes(row.id));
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

function makeRun(
  id: string,
  duration: DurationSeconds,
  settings: Partial<GameSettings> = {},
  answer = "5",
): GameRun {
  const startedAtMs = Date.UTC(2026, 0, 1);
  const base = { ...cloneDefaultSettings(), duration, ...settings };
  const problem = {
    id: `${id}-p`,
    operation: "addition" as const,
    left: 2,
    right: 3,
    operator: "+",
    answer: 5,
    prompt: "2 + 3",
  };
  return finalizeGameRun(
    base,
    [createAnswerLog(problem, answer, { id: `${id}-a`, problemStartedAtMs: startedAtMs, answeredAtMs: startedAtMs + 500 })],
    { id, startedAtMs, endedAtMs: startedAtMs + duration * 1000, rng: () => 0.5 },
  );
}

const timesTables: Partial<GameSettings> = {
  operations: ["multiplication", "division"],
  ranges: {
    addition: cloneDefaultSettings().ranges.addition,
    multiplication: { left: { min: 2, max: 12 }, right: { min: 2, max: 12 } },
  },
};

async function fetchWorker(db: unknown, path: string, init?: RequestInit): Promise<Response> {
  const { default: worker } = await import("../dist/server/index.js");
  return worker.fetch(
    new Request(`http://localhost${path}`, init),
    { DB: db, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

function callWorker(db: FakeD1, body: unknown): Promise<Response> {
  return fetchWorker(db, "/api/runs", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function seed(): FakeD1 {
  const db = new FakeD1();
  const runs = [
    makeRun("classic-60", 60),
    makeRun("classic-120", 120),
    ...Array.from({ length: 60 }, (_, index) => makeRun(`times-60-${index}`, 60, timesTables)),
    makeRun("times-120", 120, timesTables),
  ];
  db.rows = runs.map((run) => ({ id: run.id, duration: run.duration, payload: JSON.stringify(run) }));
  return db;
}

test("clearing a bracket deletes every stored run in it, and nothing else", async () => {
  const db = seed();
  assert.equal(getRunCategory(JSON.parse(db.rows[2].payload)).id, "times-tables");

  const response = await callWorker(db, { category: "times-tables", duration: 60 });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deleted: 60 });
  assert.deepEqual(db.rows.map((row) => row.id).sort(), ["classic-120", "classic-60", "times-120"]);
});

test("clearing everything reports how many rows were removed", async () => {
  const db = seed();
  const response = await callWorker(db, { all: true });
  assert.deepEqual(await response.json(), { ok: true, deleted: 63 });
  assert.equal(db.rows.length, 0);
});

test("ambiguous or malformed delete requests are refused and delete nothing", async () => {
  for (const body of [
    {},
    [],
    "not json",
    { all: "true" },
    { all: true, category: "classic", duration: 60 },
    { category: "classic", duration: 45 },
    { category: "", duration: 60 },
  ]) {
    const db = seed();
    const response = await callWorker(db, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(db.rows.length, 63);
  }
});

test("missed problems cover every stored round, beyond the leaderboard's cap", async () => {
  const db = new FakeD1();
  db.rows = Array.from({ length: 60 }, (_, index) => {
    const run = makeRun(`missed-${index}`, 60, {}, "6");
    return { id: run.id, duration: run.duration, payload: JSON.stringify(run) };
  });
  db.rows.push({ id: "broken", duration: 60, payload: "not json" });

  const call = (method: string) => fetchWorker(db, "/api/missed", { method });

  const { missed } = await (await call("GET")).json();
  assert.equal(missed.length, 60);
  assert.equal(missed[0].givenAnswer, "6");
  assert.equal(missed[0].categoryId, "classic");
  assert.equal((await call("POST")).status, 405);
});

test("the dashboard feed lists every valid stored round, beyond the leaderboard's cap", async () => {
  const db = seed();
  const { logs, ...withoutLogs } = makeRun("no-logs", 60);
  assert.equal(logs.length, 1);
  db.rows.push(
    { id: "broken", duration: 60, payload: "not json" },
    { id: "null", duration: 60, payload: "null" },
    { id: "no-logs", duration: 60, payload: JSON.stringify(withoutLogs) },
  );

  const response = await fetchWorker(db, "/api/rounds");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { rounds } = await response.json();
  assert.equal(rounds.length, 63);
  assert.deepEqual(rounds[0], {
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
  });

  const { runs } = await (await fetchWorker(db, "/api/runs")).json();
  assert.ok(runs.length < 63, "the leaderboard's own list stays capped");
});

test("the dashboard feed is read-only", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) {
    const db = seed();
    const response = await fetchWorker(db, "/api/rounds", { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET");
    assert.equal(db.rows.length, 63);
  }
});

test("one round can be fetched with its log, or is a 404", async () => {
  const db = seed();
  db.rows.push({ id: "broken", duration: 60, payload: "not json" });

  const found = await fetchWorker(db, "/api/runs?id=times-60-59");
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("cache-control"), "no-store");
  assert.deepEqual(await found.json(), { run: JSON.parse(JSON.stringify(makeRun("times-60-59", 60, timesTables))) });

  for (const id of ["missing", "broken", ""]) {
    const response = await fetchWorker(db, `/api/runs?id=${id}`);
    assert.equal(response.status, 404, `id "${id}"`);
    assert.deepEqual(await response.json(), { error: "Run not found." });
  }
});

test("the round endpoints answer 503 when the database fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const db = {
    prepare: () => ({}),
    batch: async () => {
      throw new Error("offline");
    },
  };
  for (const path of ["/api/rounds", "/api/runs?id=x"]) {
    const response = await fetchWorker(db, path);
    assert.equal(response.status, 503, path);
    assert.ok((await response.json()).error);
  }
});
