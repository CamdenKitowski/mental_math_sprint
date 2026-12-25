/** Cloudflare Worker entry point for Arithmetic Sprint. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { getRunCategory, type CategoryId } from "../app/categories";
import { sprintRoundFromRun } from "../app/dashboard/stats";
import { isDurationSeconds, type GameRun } from "../app/game-domain";
import { isGameRun, normalizeRuns } from "../app/game-storage";
import { missedEntriesFromRun } from "../app/missed-problems";
import { handleEightyRequest } from "./eighty-api";

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T>(): Promise<{ results?: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

interface D1Database {
  batch(statements: D1PreparedStatement[]): Promise<unknown>;
  prepare(query: string): D1PreparedStatement;
}

interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  ASSETS: AssetFetcher;
  DB: D1Database;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const LEADERBOARD_PATH = "/api/runs";
const MISSED_PATH = "/api/missed";
const ROUNDS_PATH = "/api/rounds";
const EIGHTY_PATH = "/api/eighty";
const MAX_REQUEST_LENGTH = 500_000;

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

async function ensureLeaderboardTable(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS game_runs (
      id TEXT PRIMARY KEY NOT NULL,
      duration INTEGER NOT NULL,
      ended_at TEXT NOT NULL,
      score INTEGER NOT NULL,
      accuracy REAL NOT NULL,
      average_response_time_ms REAL,
      payload TEXT NOT NULL
    )`),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_game_runs_duration ON game_runs (duration)",
    ),
  ]);
}

async function loadLeaderboard(db: D1Database): Promise<Response> {
  await ensureLeaderboardTable(db);
  const result = await db
    // Every row is read so old personal bests are never cut off by recency;
    // normalizeRuns decides what the app keeps showing.
    .prepare("SELECT payload FROM game_runs ORDER BY ended_at DESC")
    .all<{ payload: string }>();
  const parsed = (result.results ?? []).flatMap(({ payload }) => {
    try {
      return [JSON.parse(payload) as unknown];
    } catch {
      return [];
    }
  });

  return json({ runs: normalizeRuns(parsed).runs });
}

async function saveLeaderboardRun(
  request: Request,
  db: D1Database,
): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_REQUEST_LENGTH) {
    return json({ error: "Run payload is too large." }, 413);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return json({ error: "Run payload must be valid JSON." }, 400);
  }

  if (!isGameRun(value)) {
    return json({ error: "Run payload is invalid." }, 400);
  }

  await ensureLeaderboardTable(db);
  await db
    .prepare(`INSERT INTO game_runs (
      id, duration, ended_at, score, accuracy, average_response_time_ms, payload
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      duration = excluded.duration,
      ended_at = excluded.ended_at,
      score = excluded.score,
      accuracy = excluded.accuracy,
      average_response_time_ms = excluded.average_response_time_ms,
      payload = excluded.payload`)
    .bind(
      value.id,
      value.duration,
      value.endedAt,
      value.score,
      value.accuracy,
      value.averageResponseTimeMs,
      raw,
    )
    .run();

  return json({ ok: true }, 201);
}

/** Rows deleted per statement, well under D1's bound-parameter limit. */
const DELETE_CHUNK_SIZE = 50;

function parseRun(payload: string) {
  try {
    const value: unknown = JSON.parse(payload);
    return isGameRun(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Body is `{ "all": true }` to clear everything, or `{ "category": id,
 * "duration": seconds }` to clear one leaderboard bracket. Matching happens
 * here, against every stored row, so runs the app isn't currently showing are
 * removed too. Responds with how many rows were deleted.
 *
 * Note: there is no auth. That's fine for this local, single-player setup;
 * add a guard before ever hosting it for more than one person.
 */
async function deleteLeaderboardRuns(
  request: Request,
  db: D1Database,
): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_REQUEST_LENGTH) {
    return json({ error: "Delete request is too large." }, 413);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return json({ error: "Delete request must be valid JSON." }, 400);
  }

  const body =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const clearAll = body.all === true;
  const bracket =
    typeof body.category === "string" &&
    body.category.length > 0 &&
    body.category.length <= 300 &&
    isDurationSeconds(body.duration)
      ? { category: body.category as CategoryId, duration: body.duration }
      : null;

  // Require exactly one explicit scope so a malformed request never wipes history.
  if (clearAll === (bracket !== null)) {
    return json(
      { error: "Send either { all: true } or { category, duration }." },
      400,
    );
  }

  await ensureLeaderboardTable(db);

  if (clearAll) {
    const counted = await db
      .prepare("SELECT COUNT(*) AS total FROM game_runs")
      .first<{ total: number }>();
    await db.prepare("DELETE FROM game_runs").run();
    return json({ ok: true, deleted: counted?.total ?? 0 });
  }

  const rows = await db
    .prepare("SELECT id, payload FROM game_runs WHERE duration = ?")
    .bind(bracket!.duration)
    .all<{ id: string; payload: string }>();
  const ids = (rows.results ?? []).flatMap(({ id, payload }) => {
    const run = parseRun(payload);
    return run && getRunCategory(run).id === bracket!.category ? [id] : [];
  });

  const statements = [];
  for (let index = 0; index < ids.length; index += DELETE_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + DELETE_CHUNK_SIZE);
    statements.push(
      db
        .prepare(`DELETE FROM game_runs WHERE id IN (${chunk.map(() => "?").join(", ")})`)
        .bind(...chunk),
    );
  }
  if (statements.length > 0) await db.batch(statements);

  return json({ ok: true, deleted: ids.length });
}

/** Every stored run that is still valid, newest first, without the leaderboard's cap. */
async function loadAllRuns(db: D1Database): Promise<GameRun[]> {
  await ensureLeaderboardTable(db);
  const result = await db
    .prepare("SELECT payload FROM game_runs ORDER BY ended_at DESC")
    .all<{ payload: string }>();
  return (result.results ?? []).flatMap(({ payload }) => parseRun(payload) ?? []);
}

async function loadMissed(db: D1Database): Promise<Response> {
  return json({ missed: (await loadAllRuns(db)).flatMap(missedEntriesFromRun) });
}

/** Rounds without their problem logs, for the dashboard. */
async function loadRounds(db: D1Database): Promise<Response> {
  return json({ rounds: (await loadAllRuns(db)).map(sprintRoundFromRun) });
}

async function loadRunById(id: string, db: D1Database): Promise<Response> {
  await ensureLeaderboardTable(db);
  const row = await db
    .prepare("SELECT payload FROM game_runs WHERE id = ?")
    .bind(id)
    .first<{ payload: string }>();
  const run = row && parseRun(row.payload);
  return run ? json({ run }) : json({ error: "Run not found." }, 404);
}

async function handleLeaderboardRequest(
  request: Request,
  db: D1Database,
): Promise<Response> {
  if (request.method === "GET") {
    const id = new URL(request.url).searchParams.get("id");
    return id === null ? loadLeaderboard(db) : loadRunById(id, db);
  }
  if (request.method === "POST") return saveLeaderboardRun(request, db);
  if (request.method === "DELETE") return deleteLeaderboardRuns(request, db);
  return new Response(null, {
    status: 405,
    headers: { allow: "GET, POST, DELETE" },
  });
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === LEADERBOARD_PATH) {
      try {
        return await handleLeaderboardRequest(request, env.DB);
      } catch (error) {
        console.error("Leaderboard request failed", error);
        return json({ error: "Leaderboard is temporarily unavailable." }, 503);
      }
    }

    if (url.pathname === MISSED_PATH) {
      if (request.method !== "GET") {
        return new Response(null, { status: 405, headers: { allow: "GET" } });
      }
      try {
        return await loadMissed(env.DB);
      } catch (error) {
        console.error("Missed problems request failed", error);
        return json({ error: "Missed problems are temporarily unavailable." }, 503);
      }
    }

    if (url.pathname === ROUNDS_PATH) {
      if (request.method !== "GET") {
        return new Response(null, { status: 405, headers: { allow: "GET" } });
      }
      try {
        return await loadRounds(env.DB);
      } catch (error) {
        console.error("Rounds request failed", error);
        return json({ error: "Saved rounds are temporarily unavailable." }, 503);
      }
    }

    if (url.pathname === EIGHTY_PATH) {
      try {
        return await handleEightyRequest(request, env.DB);
      } catch (error) {
        console.error("80 in 8 request failed", error);
        return json({ error: "Quiz history is temporarily unavailable." }, 503);
      }
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;
