/** Browser-side access to saved "80 in 8" attempts (/api/eighty) and quiz settings. */
import { isEightyAttempt, normalizeAttempts } from "./domain.ts";
import { DEFAULT_EIGHTY_SETTINGS } from "./types.ts";
import type { EightyAttempt, EightySettings } from "./types.ts";

const ATTEMPTS_PATH = "/api/eighty";
const SETTINGS_KEY = "arithmetic-sprint:eighty-settings";

export type EightyLoadStatus = "ok" | "unavailable";

export interface LoadAttemptsResult {
  /** Newest first. */
  attempts: EightyAttempt[];
  status: EightyLoadStatus;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every saved attempt, newest first. Never rejects. */
export async function loadAttempts(): Promise<LoadAttemptsResult> {
  try {
    const response = await fetch(ATTEMPTS_PATH, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return { attempts: [], status: "unavailable" };

    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.attempts)) {
      return { attempts: [], status: "unavailable" };
    }
    return { attempts: normalizeAttempts(payload.attempts), status: "ok" };
  } catch {
    return { attempts: [], status: "unavailable" };
  }
}

/** Resolves to whether the server stored the attempt. */
export async function saveAttempt(attempt: EightyAttempt): Promise<boolean> {
  if (!isEightyAttempt(attempt)) return false;

  try {
    const response = await fetch(ATTEMPTS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(attempt),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Permanently deletes every saved attempt. Resolves to the number deleted,
 * or null on failure.
 */
export async function clearAttempts(): Promise<number | null> {
  try {
    const response = await fetch(ATTEMPTS_PATH, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    const deleted = isRecord(payload) ? payload.deleted : undefined;
    return typeof deleted === "number" && Number.isSafeInteger(deleted) && deleted >= 0
      ? deleted
      : 0;
  } catch {
    return null;
  }
}

/** The quiz settings last chosen on this device, or the defaults. */
export function loadEightySettings(): EightySettings {
  try {
    // `window` is missing during server rendering; that lands in the catch too.
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_EIGHTY_SETTINGS;

    const parsed: unknown = JSON.parse(raw);
    if (
      isRecord(parsed) &&
      (parsed.wrongPenalty === 1 || parsed.wrongPenalty === 2) &&
      typeof parsed.allowSkip === "boolean"
    ) {
      return { wrongPenalty: parsed.wrongPenalty, allowSkip: parsed.allowSkip };
    }
    return DEFAULT_EIGHTY_SETTINGS;
  } catch {
    return DEFAULT_EIGHTY_SETTINGS;
  }
}

export function saveEightySettings(settings: EightySettings): void {
  try {
    window.localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        wrongPenalty: settings.wrongPenalty,
        allowSkip: settings.allowSkip,
      }),
    );
  } catch {
    // Private browsing or a full quota: settings are a convenience only.
  }
}
