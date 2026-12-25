/** Saved "80 in 8" attempts (this browser's IndexedDB) and quiz settings (localStorage). */
import { readAll, removeWhere, write } from "../local-db.ts";
import { isEightyAttempt, normalizeAttempts } from "./domain.ts";
import { DEFAULT_EIGHTY_SETTINGS } from "./types.ts";
import type { EightyAttempt, EightySettings } from "./types.ts";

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

/** Every saved attempt that is still valid, newest first. Never rejects. */
export async function loadAttempts(): Promise<LoadAttemptsResult> {
  try {
    return { attempts: normalizeAttempts(await readAll("eightyAttempts")), status: "ok" };
  } catch {
    return { attempts: [], status: "unavailable" };
  }
}

/** Resolves to whether the attempt was stored. */
export async function saveAttempt(attempt: EightyAttempt): Promise<boolean> {
  if (!isEightyAttempt(attempt)) return false;

  try {
    await write("eightyAttempts", attempt);
    return true;
  } catch {
    return false;
  }
}

/**
 * Permanently deletes every saved attempt from this browser. Resolves to the
 * number deleted, or null on failure.
 */
export async function clearAttempts(): Promise<number | null> {
  try {
    return await removeWhere("eightyAttempts", () => true);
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
      (parsed.wrongPenalty === 1 || parsed.wrongPenalty === 2)
    ) {
      // Older versions also stored a skipping choice here, which no longer exists.
      return { ...DEFAULT_EIGHTY_SETTINGS, wrongPenalty: parsed.wrongPenalty };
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
      JSON.stringify({ wrongPenalty: settings.wrongPenalty }),
    );
  } catch {
    // Private browsing or a full quota: settings are a convenience only.
  }
}
