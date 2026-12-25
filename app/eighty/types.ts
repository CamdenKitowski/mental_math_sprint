/**
 * Shared contract for the "80 in 8" quiz: 80 multiple-choice mental-arithmetic
 * questions in 8 minutes, one at a time, no going back.
 *
 * This file holds types and constants only. It has no imports, so it loads in
 * the browser, the worker, and `node --experimental-strip-types` tests alike.
 * Modules that tests import (domain.ts, stats.ts) must import their siblings
 * with an explicit `.ts` extension and use erasable TypeScript only.
 */

export const EIGHTY_QUESTION_COUNT = 80;
export const EIGHTY_DURATION_SECONDS = 480;
export const EIGHTY_DURATION_MS = EIGHTY_DURATION_SECONDS * 1000;
export const EIGHTY_OPTION_COUNT = 4;

/**
 * Net score commonly reported as the pass mark, and the level usually called
 * competitive. Neither is official; the dashboard shows them as reference lines.
 */
export const EIGHTY_PASS_SCORE = 55;
export const EIGHTY_COMPETITIVE_SCORE = 65;

export const EIGHTY_OPERATIONS = [
  "addition",
  "subtraction",
  "multiplication",
  "division",
] as const;
export type EightyOperation = (typeof EIGHTY_OPERATIONS)[number];

export const EIGHTY_NUMBER_KINDS = ["integer", "decimal", "fraction"] as const;
export type EightyNumberKind = (typeof EIGHTY_NUMBER_KINDS)[number];

/** One of the 12 kind × operation cells, e.g. "decimal-multiplication". */
export type EightySkillId = `${EightyNumberKind}-${EightyOperation}`;

/** "direct" is `48 × 25`; "missing-operand" is `66 × ? = 138.6`. */
export type EightyQuestionShape = "direct" | "missing-operand";

/** Points taken off for a wrong answer. Sources disagree on which the real test uses. */
export type EightyWrongPenalty = 1 | 2;

/** Points taken off for each question left unanswered: skipped, or not reached in time. */
export const EIGHTY_UNANSWERED_PENALTY = 1;

/** What the player chooses before a quiz. */
export interface EightySettings {
  readonly wrongPenalty: EightyWrongPenalty;
  /** Always false now. Attempts saved while skipping was an option may have it on. */
  readonly allowSkip: boolean;
}

/** The settings plus the fixed rule an attempt was scored under. */
export interface EightyScoring extends EightySettings {
  /** Missing on attempts saved before unanswered questions cost points; those count 0. */
  readonly unansweredPenalty?: typeof EIGHTY_UNANSWERED_PENALTY;
}

export const DEFAULT_EIGHTY_SETTINGS: EightySettings = Object.freeze({
  wrongPenalty: 1,
  allowSkip: false,
});

export interface EightyQuestion {
  readonly id: string;
  /** Position in the quiz, 0-based (0..79). */
  readonly index: number;
  readonly operation: EightyOperation;
  readonly kind: EightyNumberKind;
  readonly skill: EightySkillId;
  readonly shape: EightyQuestionShape;
  /**
   * What is shown, without a trailing "=" for direct questions:
   * "48 × 25", "3/4 + 5/8", "14.4 ÷ 0.6", "66 × ? = 138.6".
   * Uses the symbols + − × ÷ (U+2212 minus, not a hyphen).
   */
  readonly prompt: string;
  /** EIGHTY_OPTION_COUNT distinct display strings, e.g. "1081", "2.75", "11/8". */
  readonly options: readonly string[];
  /** Index into `options` of the right answer. */
  readonly correctIndex: number;
}

/**
 * correct / incorrect: an option was picked.
 * skipped: the player pressed Skip; only in older attempts, from when that was an option.
 * unreached: time ran out first, including the question on screen at the buzzer.
 */
export type EightyAnswerStatus = "correct" | "incorrect" | "skipped" | "unreached";

export interface EightyAnswer {
  readonly question: EightyQuestion;
  /** Index into question.options, or null when skipped or unreached. */
  readonly selectedIndex: number | null;
  readonly status: EightyAnswerStatus;
  /** Milliseconds this question was on screen; null when unreached. */
  readonly responseTimeMs: number | null;
  /** Milliseconds from the start of the attempt to the answer/skip; null when unreached. */
  readonly answeredAtMs: number | null;
}

export interface EightyTotals {
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly skippedCount: number;
  readonly unreachedCount: number;
  /** correctCount + incorrectCount. */
  readonly answeredCount: number;
  /**
   * correctCount − incorrectCount × wrongPenalty
   * − (skippedCount + unreachedCount) × unansweredPenalty. May be negative.
   */
  readonly score: number;
  /** Percentage 0–100 of answered questions that were correct; 0 when none answered. */
  readonly accuracy: number;
  /** Mean responseTimeMs over answered questions; null when none answered. */
  readonly averageResponseTimeMs: number | null;
}

/** "time-up": the clock ran out. "completed": all 80 were answered or skipped first. */
export type EightyEndReason = "time-up" | "completed";

/** One finished quiz. Abandoned quizzes are never turned into attempts. */
export interface EightyAttempt extends EightyTotals {
  readonly version: 1;
  readonly id: string;
  /** ISO 8601 timestamps (Date#toISOString). */
  readonly startedAt: string;
  readonly endedAt: string;
  /** Time used, at most EIGHTY_DURATION_MS. */
  readonly elapsedMs: number;
  readonly endReason: EightyEndReason;
  readonly settings: EightyScoring;
  /** Exactly EIGHTY_QUESTION_COUNT entries, in question order. */
  readonly answers: readonly EightyAnswer[];
}

/* ------------------------------------------------------------------------
 * app/eighty/domain.ts exports (pure; injectable randomness and clock)
 *
 *   (Labels, symbols, EIGHTY_SKILLS, skillId, skillParts and skillLabel
 *   already exist in app/eighty/labels.ts.)
 *
 *   type RandomSource = () => number;            // [0, 1)
 *   function generateQuiz(options?: { rng?: RandomSource; now?: () => number }): EightyQuestion[];
 *   function createAnswer(
 *     question: EightyQuestion,
 *     selectedIndex: number | null,                // null = skipped
 *     timing: { attemptStartedAtMs: number; questionStartedAtMs: number; answeredAtMs: number },
 *   ): EightyAnswer;
 *   function summarizeAnswers(answers: readonly EightyAnswer[], settings: EightyScoring): EightyTotals;
 *   function finalizeAttempt(
 *     questions: readonly EightyQuestion[],
 *     answers: readonly EightyAnswer[],            // the ones given so far, in order
 *     options: { settings: EightySettings; startedAtMs: number; endedAtMs: number; id?: string; rng?: RandomSource },
 *   ): EightyAttempt;                              // pads the rest as "unreached"
 *   function isEightyAttempt(value: unknown): value is EightyAttempt;
 *   function normalizeAttempts(values: readonly unknown[]): EightyAttempt[]; // valid, unique by id, newest first
 * ---------------------------------------------------------------------- */

/* ------------------------------------------------------------------------
 * Dashboard statistics: result shapes for app/eighty/stats.ts (pure).
 * Every function takes attempts in any order.
 * ---------------------------------------------------------------------- */

/** One point per attempt, for trend charts. `attemptSeries` returns oldest first. */
export interface AttemptPoint {
  readonly id: string;
  readonly endedAt: string;
  /** 1-based position in the player's history, oldest = 1. */
  readonly ordinal: number;
  readonly score: number;
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly skippedCount: number;
  readonly unreachedCount: number;
  readonly answeredCount: number;
  readonly accuracy: number;
  readonly averageResponseTimeMs: number | null;
  readonly wrongPenalty: EightyWrongPenalty;
  /** 0 for attempts saved before unanswered questions cost points. */
  readonly unansweredPenalty: number;
}

export interface OverviewStats {
  readonly attemptCount: number;
  readonly bestScore: number | null;
  readonly bestAttemptId: string | null;
  readonly latestScore: number | null;
  readonly averageScore: number | null;
  /** Mean score of the latest `recentWindow` attempts. */
  readonly recentAverageScore: number | null;
  /** Mean score of the `recentWindow` attempts before those; null when there are none. */
  readonly previousAverageScore: number | null;
  readonly recentWindow: number;
  /** Pooled: total correct ÷ total answered × 100; null when nothing was answered. */
  readonly accuracy: number | null;
  readonly averageAnswered: number | null;
  /** Pooled mean response time over every answered question. */
  readonly averageResponseTimeMs: number | null;
  readonly totalAnswered: number;
  readonly totalCorrect: number;
  /** Sum of elapsedMs. */
  readonly totalPracticeMs: number;
  /** Distinct local calendar days with at least one attempt. */
  readonly practiceDays: number;
  /** Consecutive local days with an attempt, ending today or yesterday; else 0. */
  readonly currentDayStreak: number;
}

/** Totals for one group of questions (a skill, an operation, or a number kind). */
export interface GroupStats<Key extends string = string> {
  readonly key: Key;
  readonly label: string;
  /** correct + incorrect + skipped (unreached questions are not counted anywhere). */
  readonly seen: number;
  readonly answered: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly skipped: number;
  /** Percentage 0–100 of answered; null when answered is 0. */
  readonly accuracy: number | null;
  /** Mean over answered questions; null when answered is 0. */
  readonly averageResponseTimeMs: number | null;
}

export interface SkillStats extends GroupStats<EightySkillId> {
  readonly operation: EightyOperation;
  readonly kind: EightyNumberKind;
}

/** How a stretch of the quiz went, e.g. questions 1–10, pooled across attempts. */
export interface PaceBlock {
  /** "1–10" (en dash, 1-based inclusive). */
  readonly label: string;
  /** 0-based inclusive question indices. */
  readonly startIndex: number;
  readonly endIndex: number;
  readonly answered: number;
  readonly correct: number;
  readonly accuracy: number | null;
  readonly averageResponseTimeMs: number | null;
  /** Share (0–1) of this block's questions, across attempts, that were answered or skipped. */
  readonly reachRate: number;
}

export interface ResponseTimeBucket {
  /** "<2s", "2–4s", ... "10s+". */
  readonly label: string;
  readonly minMs: number;
  /** Exclusive upper bound; null for the open-ended last bucket. */
  readonly maxMs: number | null;
  readonly count: number;
  readonly correct: number;
  readonly incorrect: number;
}

/** One wrong answer, for the "recent misses" list. */
export interface MissedQuestion {
  readonly attemptId: string;
  readonly endedAt: string;
  /** 1-based question number within its attempt. */
  readonly questionNumber: number;
  readonly prompt: string;
  readonly skill: EightySkillId;
  readonly correctAnswer: string;
  readonly chosenAnswer: string;
  readonly responseTimeMs: number | null;
}

/* ------------------------------------------------------------------------
 * app/eighty/stats.ts exports
 *
 *   function attemptSeries(attempts): AttemptPoint[];                 // oldest first
 *   function overviewStats(attempts, options?: { recentWindow?: number; now?: Date }): OverviewStats; // window default 5
 *   function skillBreakdown(attempts): SkillStats[];                  // all 12, EIGHTY_SKILLS order, zeros included
 *   function operationBreakdown(attempts): GroupStats<EightyOperation>[]; // all 4
 *   function kindBreakdown(attempts): GroupStats<EightyNumberKind>[];     // all 3
 *   function paceByBlock(attempts, blockSize?: number): PaceBlock[];  // default 10 → 8 blocks
 *   function responseTimeDistribution(attempts): ResponseTimeBucket[]; // <2s, 2–4s, 4–6s, 6–8s, 8–10s, 10s+
 *   function recentMisses(attempts, limit?: number): MissedQuestion[]; // newest first, default 20
 * ---------------------------------------------------------------------- */

/* ------------------------------------------------------------------------
 * app/eighty/storage.ts exports (attempts in IndexedDB, settings in localStorage)
 *
 *   type EightyLoadStatus = "ok" | "unavailable";
 *   function loadAttempts(): Promise<{ attempts: EightyAttempt[]; status: EightyLoadStatus }>; // newest first
 *   function saveAttempt(attempt: EightyAttempt): Promise<boolean>;
 *   function clearAttempts(): Promise<number | null>;   // number deleted, or null on failure
 *   function loadEightySettings(): EightySettings;      // localStorage, falls back to defaults
 *   function saveEightySettings(settings: EightySettings): void;
 * ---------------------------------------------------------------------- */

/** Props for app/eighty/eighty-mode.tsx (default export EightyMode): the quiz tab. */
export interface EightyModeProps {
  /** False while another page is open: keeps its state, shows nothing. */
  active: boolean;
  /** Every saved attempt, newest first. */
  attempts: readonly EightyAttempt[];
  /** True until the saved attempts have arrived or failed to. */
  loading: boolean;
  /** Called once when a quiz ends normally. The parent stores it and adds it to `attempts`. */
  onAttemptFinished: (attempt: EightyAttempt) => void;
  /** Shown on the intro and results screens when saving or loading failed. */
  notice: string | null;
  /** A past attempt the dashboard asked to open; shown on the results screen. */
  reviewAttempt: EightyAttempt | null;
  /** Called when the player leaves that review. */
  onReviewClose: () => void;
  onOpenDashboard: () => void;
}

/** Props for app/eighty/attempt-results.tsx (default export AttemptResults). */
export interface AttemptResultsProps {
  attempt: EightyAttempt;
  /** Every saved attempt, newest first; may or may not include `attempt` yet. */
  attempts: readonly EightyAttempt[];
  /** True right after playing it; false when reviewing an old attempt. */
  isLatest: boolean;
  notice: string | null;
  onPlayAgain: () => void;
  /** Back to the intro screen. */
  onClose: () => void;
  onOpenDashboard: () => void;
}
