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

function makeRun(id: string, duration: DurationSeconds, settings: Partial<GameSettings> = {}): GameRun {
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
    [createAnswerLog(problem, "5", { id: `${id}-a`, problemStartedAtMs: startedAtMs, answeredAtMs: startedAtMs + 500 })],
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

async function callWorker(db: FakeD1, body: unknown) {
  const { default: worker } = await import("../dist/server/index.js");
  return worker.fetch(
    new Request("http://localhost/api/runs", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { DB: db, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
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
