/** Cloudflare Worker entry point for Arithmetic Sprint. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { isGameRun, normalizeRuns } from "../app/game-storage";

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T>(): Promise<{ results?: T[] }>;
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
    .prepare("SELECT payload FROM game_runs ORDER BY ended_at DESC LIMIT 200")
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

async function handleLeaderboardRequest(
  request: Request,
  db: D1Database,
): Promise<Response> {
  if (request.method === "GET") return loadLeaderboard(db);
  if (request.method === "POST") return saveLeaderboardRun(request, db);
  return new Response(null, {
    status: 405,
    headers: { allow: "GET, POST" },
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
