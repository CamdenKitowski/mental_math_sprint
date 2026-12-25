/**
 * /api/eighty: saved "80 in 8" quiz attempts, kept in D1.
 *
 * This module imports nothing that needs the bundler, so tests can load it
 * directly under `node --experimental-strip-types` with a fake database.
 */
import { isEightyAttempt, normalizeAttempts } from "../app/eighty/domain.ts";

/** The parts of the D1 binding this handler uses. */
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  all<T>(): Promise<{ results?: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(query: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<unknown>;
}

/** An attempt embeds all 80 questions, roughly 30–40 KB of JSON. */
export const MAX_EIGHTY_REQUEST_LENGTH = 500_000;

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

async function ensureAttemptsTable(db: D1Like): Promise<void> {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS eighty_attempts (
      id TEXT PRIMARY KEY NOT NULL,
      ended_at TEXT NOT NULL,
      score INTEGER NOT NULL,
      payload TEXT NOT NULL
    )`),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_eighty_attempts_ended_at ON eighty_attempts (ended_at)",
    ),
  ]);
}

async function loadAttempts(db: D1Like): Promise<Response> {
  await ensureAttemptsTable(db);
  // Every row is returned: the dashboard charts the whole history.
  const result = await db
    .prepare("SELECT payload FROM eighty_attempts ORDER BY ended_at DESC")
    .all<{ payload: string }>();
  const parsed = (result.results ?? []).flatMap(({ payload }) => {
    try {
      return [JSON.parse(payload) as unknown];
    } catch {
      return [];
    }
  });

  return json({ attempts: normalizeAttempts(parsed) });
}

async function saveAttempt(request: Request, db: D1Like): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_EIGHTY_REQUEST_LENGTH) {
    return json({ error: "Attempt payload is too large." }, 413);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return json({ error: "Attempt payload must be valid JSON." }, 400);
  }

  if (!isEightyAttempt(value)) {
    return json({ error: "Attempt payload is invalid." }, 400);
  }

  await ensureAttemptsTable(db);
  await db
    .prepare(`INSERT INTO eighty_attempts (id, ended_at, score, payload)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      ended_at = excluded.ended_at,
      score = excluded.score,
      payload = excluded.payload`)
    .bind(value.id, value.endedAt, value.score, raw)
    .run();

  return json({ ok: true }, 201);
}

function isClearAllRequest(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length === 1 && (value as Record<string, unknown>).all === true;
}

/**
 * Body must be exactly `{ "all": true }`, so a malformed request never wipes
 * history. Responds with how many rows were deleted.
 *
 * Note: there is no auth. That's fine for this local, single-player setup;
 * add a guard before ever hosting it for more than one person.
 */
async function deleteAttempts(request: Request, db: D1Like): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_EIGHTY_REQUEST_LENGTH) {
    return json({ error: "Delete request is too large." }, 413);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return json({ error: "Delete request must be valid JSON." }, 400);
  }

  if (!isClearAllRequest(value)) {
    return json({ error: "Send { all: true } to delete every attempt." }, 400);
  }

  await ensureAttemptsTable(db);
  const counted = await db
    .prepare("SELECT COUNT(*) AS total FROM eighty_attempts")
    .first<{ total: number }>();
  await db.prepare("DELETE FROM eighty_attempts").run();
  return json({ ok: true, deleted: counted?.total ?? 0 });
}

export async function handleEightyRequest(
  request: Request,
  db: D1Like,
): Promise<Response> {
  if (request.method === "GET") return loadAttempts(db);
  if (request.method === "POST") return saveAttempt(request, db);
  if (request.method === "DELETE") return deleteAttempts(request, db);
  return new Response(null, {
    status: 405,
    headers: { allow: "GET, POST, DELETE" },
  });
}
