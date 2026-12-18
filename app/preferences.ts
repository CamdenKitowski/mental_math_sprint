import {
  OPERATIONS,
  isDurationSeconds,
  validateGameSettings,
  type GameSettings,
  type NumberRange,
  type Operation,
} from "./game-domain";

const SETTINGS_KEY = "arithmetic-sprint:last-settings";
const PRACTICE_MODE_KEY = "arithmetic-sprint:practice-mode";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private browsing or a full quota: preferences are a convenience only.
  }
}

function toRange(value: unknown): NumberRange | null {
  if (typeof value !== "object" || value === null) return null;
  const { min, max } = value as Record<string, unknown>;
  return Number.isSafeInteger(min) && Number.isSafeInteger(max)
    ? { min: min as number, max: max as number }
    : null;
}

function toOperandRanges(value: unknown) {
  if (typeof value !== "object" || value === null) return null;
  const { left, right } = value as Record<string, unknown>;
  const leftRange = toRange(left);
  const rightRange = toRange(right);
  return leftRange && rightRange ? { left: leftRange, right: rightRange } : null;
}

/** The settings of the last round started on this device, if still valid. */
export function loadLastSettings(): GameSettings | null {
  const raw = readStorage(SETTINGS_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const ranges = parsed.ranges as Record<string, unknown> | undefined;
    const addition = toOperandRanges(ranges?.addition);
    const multiplication = toOperandRanges(ranges?.multiplication);
    const operations = Array.isArray(parsed.operations)
      ? parsed.operations.filter((operation): operation is Operation =>
          OPERATIONS.includes(operation as Operation),
        )
      : [];

    if (!isDurationSeconds(parsed.duration) || !addition || !multiplication) {
      return null;
    }

    const settings: GameSettings = {
      duration: parsed.duration,
      operations,
      ranges: { addition, multiplication },
    };
    return validateGameSettings(settings).valid ? settings : null;
  } catch {
    return null;
  }
}

export function saveLastSettings(settings: GameSettings): void {
  writeStorage(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadPracticeMode(): boolean {
  return readStorage(PRACTICE_MODE_KEY) === "on";
}

export function savePracticeMode(enabled: boolean): void {
  writeStorage(PRACTICE_MODE_KEY, enabled ? "on" : "off");
}
