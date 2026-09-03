import {
  OPERATION_SYMBOLS,
  compareLeaderboardRuns,
  validateGameSettings,
} from "./game-domain.ts";
import type {
  GameSettings,
  AnswerLog,
  DurationSeconds,
  GameRun,
  Problem,
} from "./game-domain.ts";

export const RUNS_STORAGE_KEY = "arithmetic-sprint:history:v1";
export const MAX_SAVED_RUNS = 200;
export const MAX_SAVED_RUNS_PER_DURATION = 40;

const STORAGE_VERSION = 1;
const DURATIONS: readonly DurationSeconds[] = [30, 60, 120, 300, 600];
const OPERATIONS = [
  "addition",
  "subtraction",
  "multiplication",
  "division",
] as const;
const LOG_STATUSES = ["correct", "incorrect", "unanswered"] as const;

export type StorageLoadStatus =
  | "ok"
  | "empty"
  | "recovered"
  | "corrupt"
  | "unavailable";

export interface LoadRunsResult {
  runs: GameRun[];
  status: StorageLoadStatus;
  rejectedCount: number;
}

interface StoredRuns {
  version: typeof STORAGE_VERSION;
  runs: GameRun[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNullableSafeInteger(value: unknown): value is number | null {
  return value === null || isSafeInteger(value);
}

function isNullableNonNegativeFiniteNumber(
  value: unknown,
): value is number | null {
  return value === null || isNonNegativeFiniteNumber(value);
}

function isDuration(value: unknown): value is DurationSeconds {
  return DURATIONS.includes(value as DurationSeconds);
}

function isIsoDate(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isRange(value: unknown): boolean {
  if (!isRecord(value)) return false;

  return (
    isSafeInteger(value.min) &&
    isSafeInteger(value.max) &&
    value.min <= value.max
  );
}

function isRangePair(value: unknown): boolean {
  return isRecord(value) && isRange(value.left) && isRange(value.right);
}

function isSettings(value: unknown, duration: DurationSeconds): boolean {
  if (!isRecord(value)) return false;
  if (value.duration !== duration || !isDuration(value.duration)) return false;
  if (!Array.isArray(value.operations) || value.operations.length === 0) {
    return false;
  }

  const operationsAreValid = value.operations.every(
    (operation) =>
      typeof operation === "string" &&
      OPERATIONS.includes(operation as (typeof OPERATIONS)[number]),
  );

  const operationsAreUnique =
    new Set(value.operations).size === value.operations.length;

  if (!operationsAreValid || !operationsAreUnique || !isRecord(value.ranges)) {
    return false;
  }

  if (
    !isRangePair(value.ranges.addition) ||
    !isRangePair(value.ranges.multiplication)
  ) {
    return false;
  }

  return validateGameSettings(value as unknown as GameSettings).valid;
}

function isProblem(value: unknown): value is Problem {
  if (!isRecord(value)) return false;

  const fieldsAreValid =
    isNonEmptyString(value.id) &&
    typeof value.operation === "string" &&
    OPERATIONS.includes(value.operation as (typeof OPERATIONS)[number]) &&
    isSafeInteger(value.left) &&
    isSafeInteger(value.right) &&
    isNonEmptyString(value.operator) &&
    isSafeInteger(value.answer) &&
    isNonEmptyString(value.prompt);

  if (!fieldsAreValid) return false;

  const problem = value as unknown as Problem;
  let expectedAnswer: number;
  switch (problem.operation) {
    case "addition":
      expectedAnswer = problem.left + problem.right;
      break;
    case "subtraction":
      expectedAnswer = problem.left - problem.right;
      break;
    case "multiplication":
      expectedAnswer = problem.left * problem.right;
      break;
    case "division":
      if (problem.right === 0 || problem.left % problem.right !== 0) return false;
      expectedAnswer = problem.left / problem.right;
      break;
  }

  return (
    Number.isSafeInteger(expectedAnswer) &&
    problem.operator === OPERATION_SYMBOLS[problem.operation] &&
    problem.answer === expectedAnswer &&
    problem.prompt === `${problem.left} ${problem.operator} ${problem.right}`
  );
}

function isAnswerLog(value: unknown): value is AnswerLog {
  if (!isRecord(value) || !isProblem(value.problem)) return false;

  const statusIsValid =
    typeof value.status === "string" &&
    LOG_STATUSES.includes(value.status as (typeof LOG_STATUSES)[number]);

  const sharedFieldsAreValid =
    isNonEmptyString(value.id) &&
    statusIsValid &&
    isNullableSafeInteger(value.userAnswer) &&
    (value.rawAnswer === null || typeof value.rawAnswer === "string") &&
    (value.isCorrect === null || typeof value.isCorrect === "boolean") &&
    isNullableNonNegativeFiniteNumber(value.answeredAtMs) &&
    isNullableNonNegativeFiniteNumber(value.responseTimeMs);

  if (!sharedFieldsAreValid) return false;

  if (value.status === "unanswered") {
    return (
      value.userAnswer === null &&
      value.rawAnswer === null &&
      value.isCorrect === null &&
      value.answeredAtMs === null
    );
  }

  if (
    value.userAnswer === null ||
    typeof value.rawAnswer !== "string" ||
    value.answeredAtMs === null
  ) {
    return false;
  }

  const expectedCorrectness = value.userAnswer === value.problem.answer;
  return (
    value.isCorrect === expectedCorrectness &&
    value.status === (expectedCorrectness ? "correct" : "incorrect")
  );
}

function isGameRun(value: unknown): value is GameRun {
  if (!isRecord(value) || !isDuration(value.duration)) return false;

  if (!Array.isArray(value.logs) || !value.logs.every(isAnswerLog)) {
    return false;
  }

  const correctCount = value.logs.filter(
    (log) => log.status === "correct",
  ).length;
  const incorrectCount = value.logs.filter(
    (log) => log.status === "incorrect",
  ).length;
  const unansweredCount = value.logs.filter(
    (log) => log.status === "unanswered",
  ).length;
  const attemptedCount = correctCount + incorrectCount;
  const expectedAccuracy =
    attemptedCount === 0 ? 0 : (correctCount / attemptedCount) * 100;
  const responseTimes = value.logs.flatMap((log) =>
    log.status !== "unanswered" && log.responseTimeMs !== null
      ? [log.responseTimeMs]
      : [],
  );
  const expectedAverageResponseTime =
    responseTimes.length === 0
      ? null
      : Math.round(
          responseTimes.reduce((total, time) => total + time, 0) /
            responseTimes.length,
        );

  return (
    isNonEmptyString(value.id) &&
    isIsoDate(value.startedAt) &&
    isIsoDate(value.endedAt) &&
    Date.parse(value.endedAt) >= Date.parse(value.startedAt) &&
    isNonNegativeInteger(value.elapsedMs) &&
    isSettings(value.settings, value.duration) &&
    isNonNegativeInteger(value.score) &&
    isNonNegativeInteger(value.correctCount) &&
    isNonNegativeInteger(value.incorrectCount) &&
    isNonNegativeInteger(value.unansweredCount) &&
    isNonNegativeInteger(value.attemptedCount) &&
    isNonNegativeInteger(value.problemsSeen) &&
    typeof value.accuracy === "number" &&
    Number.isFinite(value.accuracy) &&
    value.accuracy >= 0 &&
    value.accuracy <= 100 &&
    isNullableNonNegativeFiniteNumber(value.averageResponseTimeMs) &&
    new Set(value.logs.map((log) => log.id)).size === value.logs.length &&
    value.score === correctCount &&
    value.correctCount === correctCount &&
    value.incorrectCount === incorrectCount &&
    value.unansweredCount === unansweredCount &&
    value.attemptedCount === attemptedCount &&
    value.problemsSeen === value.logs.length &&
    value.accuracy === expectedAccuracy &&
    value.averageResponseTimeMs === expectedAverageResponseTime
  );
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function newestFirst(left: GameRun, right: GameRun): number {
  return Date.parse(right.endedAt) - Date.parse(left.endedAt);
}

function normalizeRuns(values: readonly unknown[]): {
  runs: GameRun[];
  rejectedCount: number;
} {
  const uniqueRuns = new Map<string, GameRun>();
  let rejectedCount = 0;

  for (const value of values) {
    if (!isGameRun(value)) {
      rejectedCount += 1;
      continue;
    }

    const existing = uniqueRuns.get(value.id);
    if (existing) {
      rejectedCount += 1;
      if (Date.parse(value.endedAt) > Date.parse(existing.endedAt)) {
        uniqueRuns.set(value.id, value);
      }
      continue;
    }

    uniqueRuns.set(value.id, value);
  }

  const keptRuns: GameRun[] = [];
  for (const duration of DURATIONS) {
    const durationRuns = [...uniqueRuns.values()].filter(
      (run) => run.duration === duration,
    );
    const ranked = [...durationRuns].sort(compareLeaderboardRuns);
    const recent = [...durationRuns].sort(newestFirst);
    const keep = new Map<string, GameRun>();

    // Retain enduring personal bests and recent history for every timing mode.
    for (const run of ranked.slice(0, MAX_SAVED_RUNS_PER_DURATION / 2)) {
      keep.set(run.id, run);
    }
    for (const run of recent.slice(0, MAX_SAVED_RUNS_PER_DURATION / 2)) {
      keep.set(run.id, run);
    }
    for (const run of ranked) {
      if (keep.size >= MAX_SAVED_RUNS_PER_DURATION) break;
      keep.set(run.id, run);
    }

    keptRuns.push(...keep.values());
    rejectedCount += Math.max(0, durationRuns.length - keep.size);
  }

  const sorted = keptRuns.sort(newestFirst);

  return {
    runs: sorted.slice(0, MAX_SAVED_RUNS),
    rejectedCount,
  };
}

export function loadRunsWithStatus(): LoadRunsResult {
  const storage = getStorage();
  if (!storage) {
    return { runs: [], status: "unavailable", rejectedCount: 0 };
  }

  let raw: string | null;
  try {
    raw = storage.getItem(RUNS_STORAGE_KEY);
  } catch {
    return { runs: [], status: "unavailable", rejectedCount: 0 };
  }

  if (raw === null) {
    return { runs: [], status: "empty", rejectedCount: 0 };
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    // Accept the original bare-array representation so valid entries can be
    // retained if an early build wrote data before the v1 envelope was added.
    const isLegacyArray = Array.isArray(parsed);
    const values = isLegacyArray
      ? parsed
      : isRecord(parsed) &&
          parsed.version === STORAGE_VERSION &&
          Array.isArray(parsed.runs)
        ? parsed.runs
        : null;

    if (!values) {
      return { runs: [], status: "corrupt", rejectedCount: 0 };
    }

    const result = normalizeRuns(values);
    const recovered = isLegacyArray || result.rejectedCount > 0;

    if (recovered) {
      const migrated: StoredRuns = {
        version: STORAGE_VERSION,
        runs: result.runs,
      };

      try {
        storage.setItem(RUNS_STORAGE_KEY, JSON.stringify(migrated));
      } catch {
        // Reading recovered history is still useful when storage is read-only.
      }
    }

    return {
      ...result,
      status: recovered ? "recovered" : "ok",
    };
  } catch {
    return { runs: [], status: "corrupt", rejectedCount: 0 };
  }
}

export function loadRuns(): GameRun[] {
  return loadRunsWithStatus().runs;
}

export function saveRun(run: GameRun): boolean {
  if (!isGameRun(run)) return false;

  const storage = getStorage();
  if (!storage) return false;

  const currentRuns = loadRuns().filter((savedRun) => savedRun.id !== run.id);
  const normalized = normalizeRuns([run, ...currentRuns]);
  const payload: StoredRuns = {
    version: STORAGE_VERSION,
    runs: normalized.runs,
  };

  try {
    storage.setItem(RUNS_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearRuns(): boolean {
  const storage = getStorage();
  if (!storage) return false;

  try {
    storage.removeItem(RUNS_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
