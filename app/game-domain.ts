/**
 * Framework-agnostic domain helpers for the arithmetic game.
 *
 * The defaults and inverse-problem rules mirror arithmetic.zetamac.com:
 * subtraction reverses an addition problem and division reverses a
 * multiplication problem. The module deliberately contains no browser APIs so
 * it can be reused from UI, persistence, and tests.
 */

export const OPERATIONS = [
  "addition",
  "subtraction",
  "multiplication",
  "division",
] as const;

export type Operation = (typeof OPERATIONS)[number];

export const OPERATION_LABELS: Readonly<Record<Operation, string>> = {
  addition: "Addition",
  subtraction: "Subtraction",
  multiplication: "Multiplication",
  division: "Division",
};

export const OPERATION_SYMBOLS: Readonly<Record<Operation, string>> = {
  addition: "+",
  subtraction: "−",
  multiplication: "×",
  division: "÷",
};

export const DURATION_OPTIONS = [30, 60, 120, 300, 600] as const;
export const GAME_DURATIONS = DURATION_OPTIONS;

export type DurationSeconds = (typeof DURATION_OPTIONS)[number];

export interface NumberRange {
  readonly min: number;
  readonly max: number;
}

export interface OperandRanges {
  readonly left: NumberRange;
  readonly right: NumberRange;
}

/** Subtraction shares addition ranges; division shares multiplication ranges. */
export interface GameRanges {
  readonly addition: OperandRanges;
  readonly multiplication: OperandRanges;
}

export interface GameSettings {
  readonly duration: DurationSeconds;
  readonly operations: readonly Operation[];
  readonly ranges: GameRanges;
  /**
   * Set for rounds that replay missed problems: the category id they came
   * from, or "all". Operations and ranges are then unused defaults.
   */
  readonly missed?: string;
  /** The first wrong answer ends the round. */
  readonly suddenDeath?: boolean;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = Object.freeze({
  duration: 120,
  operations: Object.freeze([...OPERATIONS]),
  ranges: Object.freeze({
    addition: Object.freeze({
      left: Object.freeze({ min: 2, max: 100 }),
      right: Object.freeze({ min: 2, max: 100 }),
    }),
    multiplication: Object.freeze({
      left: Object.freeze({ min: 2, max: 12 }),
      right: Object.freeze({ min: 2, max: 100 }),
    }),
  }),
});

export const DEFAULT_SETTINGS = DEFAULT_GAME_SETTINGS;

export interface Problem {
  readonly id: string;
  readonly operation: Operation;
  readonly left: number;
  readonly right: number;
  readonly operator: string;
  readonly answer: number;
  readonly prompt: string;
  /** In a missed-problems round, the category id this was first missed in. */
  readonly section?: string;
}

export type AnswerStatus = "correct" | "incorrect" | "unanswered";

export interface AnswerLog {
  readonly id: string;
  readonly problem: Problem;
  readonly userAnswer: number | null;
  readonly rawAnswer: string | null;
  readonly isCorrect: boolean | null;
  readonly status: AnswerStatus;
  readonly answeredAtMs: number | null;
  readonly responseTimeMs: number | null;
}

export interface RunSummary {
  readonly score: number;
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly unansweredCount: number;
  readonly attemptedCount: number;
  readonly problemsSeen: number;
  /** Percentage in the inclusive range 0–100. Unanswered problems are excluded. */
  readonly accuracy: number;
  readonly averageResponseTimeMs: number | null;
}

export interface GameRun extends RunSummary {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly elapsedMs: number;
  readonly duration: DurationSeconds;
  readonly settings: GameSettings;
  readonly logs: readonly AnswerLog[];
}

export type RandomSource = () => number;
export type NowSource = () => number;

export interface SettingsValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export interface GenerateProblemOptions {
  readonly rng?: RandomSource;
  readonly id?: string;
  readonly now?: NowSource;
}

export interface CreateAnswerLogOptions {
  readonly id?: string;
  readonly problemStartedAtMs?: number;
  readonly answeredAtMs?: number;
  readonly now?: NowSource;
  readonly rng?: RandomSource;
}

export interface CreateUnansweredLogOptions {
  readonly id?: string;
  readonly problemStartedAtMs?: number;
  readonly endedAtMs?: number;
  readonly now?: NowSource;
  readonly rng?: RandomSource;
}

export interface FinalizeRunOptions {
  readonly id?: string;
  readonly startedAtMs: number;
  readonly endedAtMs?: number;
  readonly now?: NowSource;
  readonly rng?: RandomSource;
  /** The problem still visible when time expires, if it has not been logged. */
  readonly finalProblem?: Problem;
  readonly finalProblemStartedAtMs?: number;
}

export type LeaderboardByDuration = Record<DurationSeconds, GameRun[]>;

const MAX_RANGE_SIZE = 1_000_000;

function isOperation(value: unknown): value is Operation {
  return typeof value === "string" && OPERATIONS.includes(value as Operation);
}

export function isDurationSeconds(value: unknown): value is DurationSeconds {
  return (
    typeof value === "number" &&
    DURATION_OPTIONS.includes(value as DurationSeconds)
  );
}

/** Returns validation messages for a single inclusive integer range. */
export function validateRange(range: NumberRange, label = "Range:"): string[] {
  const errors: string[] = [];

  if (!Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max)) {
    errors.push(`${label} use whole numbers.`);
    return errors;
  }

  if (range.min > range.max) {
    errors.push(`${label} the minimum is above the maximum.`);
    return errors;
  }

  if (range.max - range.min + 1 > MAX_RANGE_SIZE) {
    errors.push(`${label} no more than ${MAX_RANGE_SIZE} different numbers.`);
  }

  return errors;
}

export function isValidRange(range: NumberRange): boolean {
  return validateRange(range).length === 0;
}

function maximumAbsoluteValue(range: NumberRange): number {
  return Math.max(Math.abs(range.min), Math.abs(range.max));
}

function additionExtremaAreSafe(
  left: NumberRange,
  right: NumberRange,
): boolean {
  return [
    left.min + right.min,
    left.min + right.max,
    left.max + right.min,
    left.max + right.max,
  ].every(Number.isSafeInteger);
}

export function validateGameSettings(
  settings: GameSettings,
): SettingsValidationResult {
  const errors: string[] = [];

  if (!isDurationSeconds(settings.duration)) {
    errors.push("Choose one of the available round lengths.");
  }

  if (settings.operations.length === 0) {
    errors.push("Choose at least one operation.");
  }

  const unknownOperation = settings.operations.find(
    (operation) => !isOperation(operation),
  );
  if (unknownOperation !== undefined) {
    errors.push(`Unknown operation: ${String(unknownOperation)}.`);
  }

  if (new Set(settings.operations).size !== settings.operations.length) {
    errors.push("Each operation can only be selected once.");
  }

  // Named as on the setup screen.
  const { addition, multiplication } = settings.ranges;
  const rangeErrors = [
    ...validateRange(addition.left, "Add and subtract, first number:"),
    ...validateRange(addition.right, "Add and subtract, second number:"),
    ...validateRange(multiplication.left, "Multiply and divide, first number:"),
    ...validateRange(multiplication.right, "Multiply and divide, second number:"),
  ];
  errors.push(...rangeErrors);

  if (rangeErrors.length === 0) {
    if (
      !additionExtremaAreSafe(
        settings.ranges.addition.left,
        settings.ranges.addition.right,
      )
    ) {
      errors.push("The add and subtract numbers can give answers outside the safe integer range.");
    }

    const productMax =
      maximumAbsoluteValue(settings.ranges.multiplication.left) *
      maximumAbsoluteValue(settings.ranges.multiplication.right);
    if (!Number.isSafeInteger(productMax)) {
      errors.push("The multiply and divide numbers can give answers outside the safe integer range.");
    }

    const divisorRange = settings.ranges.multiplication.left;
    if (
      settings.operations.includes("division") &&
      divisorRange.min === 0 &&
      divisorRange.max === 0
    ) {
      errors.push("Division needs a non-zero first number.");
    }
  }

  return { valid: errors.length === 0, errors };
}

export const validateSettings = validateGameSettings;

export function cloneDefaultSettings(): GameSettings {
  return {
    duration: DEFAULT_GAME_SETTINGS.duration,
    operations: [...DEFAULT_GAME_SETTINGS.operations],
    ranges: {
      addition: {
        left: { ...DEFAULT_GAME_SETTINGS.ranges.addition.left },
        right: { ...DEFAULT_GAME_SETTINGS.ranges.addition.right },
      },
      multiplication: {
        left: { ...DEFAULT_GAME_SETTINGS.ranges.multiplication.left },
        right: { ...DEFAULT_GAME_SETTINGS.ranges.multiplication.right },
      },
    },
  };
}

function assertValidSettings(settings: GameSettings): void {
  const result = validateGameSettings(settings);
  if (!result.valid) {
    throw new RangeError(result.errors.join(" "));
  }
}

function readRandom(rng: RandomSource): number {
  const value = rng();
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("Random source must return a number from 0 (inclusive) to 1 (exclusive).");
  }
  return value;
}

export function randomIntInclusive(
  min: number,
  max: number,
  rng: RandomSource = Math.random,
): number {
  const range = { min, max };
  const errors = validateRange(range);
  if (errors.length > 0) {
    throw new RangeError(errors.join(" "));
  }
  return min + Math.floor(readRandom(rng) * (max - min + 1));
}

function randomNonZeroInt(range: NumberRange, rng: RandomSource): number {
  if (range.min === 0 && range.max === 0) {
    throw new RangeError("Cannot choose a non-zero number from a zero-only range.");
  }

  const containsZero = range.min <= 0 && range.max >= 0;
  if (!containsZero) {
    return randomIntInclusive(range.min, range.max, rng);
  }

  const count = range.max - range.min;
  const zeroIndex = -range.min;
  const index = Math.floor(readRandom(rng) * count);
  return range.min + (index >= zeroIndex ? index + 1 : index);
}

export function createDomainId(
  prefix: "problem" | "answer" | "run",
  now: NowSource = Date.now,
  rng: RandomSource = Math.random,
): string {
  const timestamp = Math.max(0, Math.trunc(now())).toString(36);
  const randomPart = Math.floor(readRandom(rng) * 0x1_0000_0000)
    .toString(36)
    .padStart(7, "0");
  return `${prefix}-${timestamp}-${randomPart}`;
}

function normalizeGenerateOptions(
  options: GenerateProblemOptions | RandomSource,
): Required<Pick<GenerateProblemOptions, "rng" | "now">> &
  Pick<GenerateProblemOptions, "id"> {
  if (typeof options === "function") {
    return { rng: options, now: Date.now };
  }
  return {
    rng: options.rng ?? Math.random,
    now: options.now ?? Date.now,
    id: options.id,
  };
}

/** Generates one uniformly selected enabled operation and exact integer answer. */
export function generateProblem(
  settings: GameSettings = DEFAULT_GAME_SETTINGS,
  options: GenerateProblemOptions | RandomSource = {},
): Problem {
  assertValidSettings(settings);
  const normalized = normalizeGenerateOptions(options);
  const operation =
    settings.operations[
      Math.floor(readRandom(normalized.rng) * settings.operations.length)
    ];

  let left: number;
  let right: number;
  let answer: number;

  if (operation === "addition" || operation === "subtraction") {
    const first = randomIntInclusive(
      settings.ranges.addition.left.min,
      settings.ranges.addition.left.max,
      normalized.rng,
    );
    const second = randomIntInclusive(
      settings.ranges.addition.right.min,
      settings.ranges.addition.right.max,
      normalized.rng,
    );

    if (operation === "addition") {
      left = first;
      right = second;
      answer = first + second;
    } else {
      // Reverse `first + second` just like the reference game.
      left = first + second;
      right = first;
      answer = second;
    }
  } else {
    const first =
      operation === "division"
        ? randomNonZeroInt(settings.ranges.multiplication.left, normalized.rng)
        : randomIntInclusive(
            settings.ranges.multiplication.left.min,
            settings.ranges.multiplication.left.max,
            normalized.rng,
          );
    const second = randomIntInclusive(
      settings.ranges.multiplication.right.min,
      settings.ranges.multiplication.right.max,
      normalized.rng,
    );

    if (operation === "multiplication") {
      left = first;
      right = second;
      answer = first * second;
    } else {
      // Reverse `first × second`, guaranteeing division has an integer answer.
      left = first * second;
      right = first;
      answer = second;
    }
  }

  const operator = OPERATION_SYMBOLS[operation];
  return {
    id:
      normalized.id ??
      createDomainId("problem", normalized.now, normalized.rng),
    operation,
    left,
    right,
    operator,
    answer,
    prompt: `${left} ${operator} ${right}`,
  };
}

/** Parses a complete base-10 integer; decimals, exponents, and unsafe values fail. */
export function parseIntegerAnswer(rawAnswer: string): number | null {
  const normalized = rawAnswer.trim();
  if (!/^[+-]?\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function elapsed(startedAtMs: number | undefined, endedAtMs: number): number | null {
  if (startedAtMs === undefined || !Number.isFinite(startedAtMs)) {
    return null;
  }
  return Math.max(0, Math.round(endedAtMs - startedAtMs));
}

export function createAnswerLog(
  problem: Problem,
  rawAnswer: string,
  options: CreateAnswerLogOptions = {},
): AnswerLog {
  const now = options.now ?? Date.now;
  const rng = options.rng ?? Math.random;
  const answeredAtMs = options.answeredAtMs ?? now();
  const userAnswer = parseIntegerAnswer(rawAnswer);
  const isCorrect = userAnswer !== null && userAnswer === problem.answer;

  return {
    id: options.id ?? createDomainId("answer", () => answeredAtMs, rng),
    problem,
    userAnswer,
    rawAnswer,
    isCorrect,
    status: isCorrect ? "correct" : "incorrect",
    answeredAtMs,
    responseTimeMs: elapsed(options.problemStartedAtMs, answeredAtMs),
  };
}

export const evaluateAnswer = createAnswerLog;

export function createUnansweredLog(
  problem: Problem,
  options: CreateUnansweredLogOptions = {},
): AnswerLog {
  const now = options.now ?? Date.now;
  const rng = options.rng ?? Math.random;
  const endedAtMs = options.endedAtMs ?? now();

  return {
    id: options.id ?? createDomainId("answer", () => endedAtMs, rng),
    problem,
    userAnswer: null,
    rawAnswer: null,
    isCorrect: null,
    status: "unanswered",
    answeredAtMs: null,
    responseTimeMs: elapsed(options.problemStartedAtMs, endedAtMs),
  };
}

export function summarizeLogs(logs: readonly AnswerLog[]): RunSummary {
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  let responseTimeTotal = 0;
  let timedAttemptCount = 0;

  for (const log of logs) {
    if (log.status === "correct") correctCount += 1;
    else if (log.status === "incorrect") incorrectCount += 1;
    else unansweredCount += 1;

    if (log.status !== "unanswered" && log.responseTimeMs !== null) {
      responseTimeTotal += log.responseTimeMs;
      timedAttemptCount += 1;
    }
  }

  const attemptedCount = correctCount + incorrectCount;
  return {
    score: correctCount,
    correctCount,
    incorrectCount,
    unansweredCount,
    attemptedCount,
    problemsSeen: logs.length,
    accuracy:
      attemptedCount === 0 ? 0 : (correctCount / attemptedCount) * 100,
    averageResponseTimeMs:
      timedAttemptCount === 0
        ? null
        : Math.round(responseTimeTotal / timedAttemptCount),
  };
}

function copySettings(settings: GameSettings): GameSettings {
  return {
    duration: settings.duration,
    operations: [...settings.operations],
    ranges: {
      addition: {
        left: { ...settings.ranges.addition.left },
        right: { ...settings.ranges.addition.right },
      },
      multiplication: {
        left: { ...settings.ranges.multiplication.left },
        right: { ...settings.ranges.multiplication.right },
      },
    },
    ...(settings.missed === undefined ? {} : { missed: settings.missed }),
    ...(settings.suddenDeath ? { suddenDeath: true } : {}),
  };
}

/** Creates the persisted run and appends a final unanswered problem when supplied. */
export function finalizeGameRun(
  settings: GameSettings,
  answerLogs: readonly AnswerLog[],
  options: FinalizeRunOptions,
): GameRun {
  assertValidSettings(settings);
  const now = options.now ?? Date.now;
  const rng = options.rng ?? Math.random;
  const endedAtMs = options.endedAtMs ?? now();
  const startedAtMs = Math.min(options.startedAtMs, endedAtMs);
  let logs = [...answerLogs];

  if (
    options.finalProblem !== undefined &&
    !logs.some((log) => log.problem.id === options.finalProblem?.id)
  ) {
    logs = [
      ...logs,
      createUnansweredLog(options.finalProblem, {
        endedAtMs,
        problemStartedAtMs: options.finalProblemStartedAtMs,
        rng,
      }),
    ];
  }

  const summary = summarizeLogs(logs);
  return {
    id: options.id ?? createDomainId("run", () => endedAtMs, rng),
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    elapsedMs: Math.max(0, Math.round(endedAtMs - startedAtMs)),
    duration: settings.duration,
    settings: copySettings(settings),
    ...summary,
    logs,
  };
}

export const createGameRun = finalizeGameRun;

function endedAtTime(run: Pick<GameRun, "endedAt">): number {
  const parsed = Date.parse(run.endedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** What a leaderboard place depends on. */
export type RankedScore = Pick<
  GameRun,
  "id" | "score" | "accuracy" | "averageResponseTimeMs" | "endedAt"
>;

/** Best score first, then accuracy, response speed, recency, and stable id. */
export function compareLeaderboardRuns(a: RankedScore, b: RankedScore): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.accuracy !== b.accuracy) return b.accuracy - a.accuracy;

  const aResponse = a.averageResponseTimeMs ?? Number.POSITIVE_INFINITY;
  const bResponse = b.averageResponseTimeMs ?? Number.POSITIVE_INFINITY;
  if (aResponse !== bResponse) return aResponse - bResponse;

  const recencyDifference = endedAtTime(b) - endedAtTime(a);
  if (recencyDifference !== 0) return recencyDifference;
  return a.id.localeCompare(b.id);
}

export function getLeaderboardForDuration(
  runs: readonly GameRun[],
  duration: DurationSeconds,
  limit = Number.POSITIVE_INFINITY,
): GameRun[] {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : Number.POSITIVE_INFINITY;
  return runs
    .filter((run) => run.duration === duration)
    .sort(compareLeaderboardRuns)
    .slice(0, safeLimit);
}

export function groupLeaderboardByDuration(
  runs: readonly GameRun[],
  limitPerDuration = Number.POSITIVE_INFINITY,
): LeaderboardByDuration {
  return Object.fromEntries(
    DURATION_OPTIONS.map((duration) => [
      duration,
      getLeaderboardForDuration(runs, duration, limitPerDuration),
    ]),
  ) as LeaderboardByDuration;
}

export const sortLeaderboardByDuration = groupLeaderboardByDuration;
