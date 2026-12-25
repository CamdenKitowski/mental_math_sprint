import type { CategoryId } from "../categories.ts";
import type { EightyAttempt } from "../eighty/types.ts";
import type { DurationSeconds, Operation } from "../game-domain.ts";

/** Which scores the dashboard shows. */
export type GameFilter = "all" | "sprint" | "eighty";

export interface OperationTally {
  readonly answered: number;
  readonly correct: number;
  /** Summed over the answered problems. */
  readonly responseTimeMs: number;
}

/**
 * One saved sprint round without its problem log. The leaderboard only keeps a
 * capped selection of rounds in memory; the dashboard counts every saved one.
 */
export interface SprintRound {
  readonly id: string;
  readonly endedAt: string;
  readonly duration: DurationSeconds;
  readonly categoryId: CategoryId;
  readonly score: number;
  readonly answered: number;
  readonly correct: number;
  readonly incorrect: number;
  /** 0–100. */
  readonly accuracy: number;
  readonly averageResponseTimeMs: number | null;
  readonly elapsedMs: number;
  /** Only operations with at least one answer. */
  readonly operations: Readonly<Partial<Record<Operation, OperationTally>>>;
}

/** A sprint round or a quiz attempt, in the terms both share. */
export interface ScoreEntry {
  readonly game: "sprint" | "eighty";
  readonly id: string;
  readonly endedAt: string;
  /** "Classic, 2 min" or "80 in 8". */
  readonly label: string;
  readonly score: number;
  readonly answered: number;
  readonly correct: number;
  readonly accuracy: number;
  readonly averageResponseTimeMs: number | null;
  readonly elapsedMs: number;
}

export interface Overview {
  readonly rounds: number;
  readonly answered: number;
  readonly correct: number;
  /** Pooled, 0–100; null when nothing was answered. */
  readonly accuracy: number | null;
  /** Pooled over every answered question. */
  readonly averageResponseTimeMs: number | null;
  readonly practiceMs: number;
  /** Consecutive local days with a round, ending today or yesterday; else 0. */
  readonly dayStreak: number;
}

/** Answers given on one local calendar day; days without any are included as zeros. */
export interface ActivityDay {
  /** Local date as YYYY-MM-DD. */
  readonly date: string;
  readonly sprint: number;
  readonly eighty: number;
}

export interface OperationTotals {
  readonly operation: Operation;
  readonly answered: number;
  readonly correct: number;
  readonly accuracy: number | null;
  readonly averageResponseTimeMs: number | null;
}

/** Sprint scores only compare within one category and round length. */
export interface SprintBracket {
  /** `${categoryId}|${duration}` */
  readonly key: string;
  readonly categoryId: CategoryId;
  readonly duration: DurationSeconds;
  /** "Classic, 2 min"; includes the ranges when two setups share a name. */
  readonly label: string;
  /** Oldest first. */
  readonly rounds: readonly SprintRound[];
  readonly best: SprintRound;
  readonly latest: SprintRound;
  readonly averageScore: number;
}

export interface AllViewProps {
  /** In the selected range, newest first. */
  rounds: readonly SprintRound[];
  attempts: readonly EightyAttempt[];
  /** From the whole history: a streak is about today, not the selected range. */
  dayStreak: number;
  onOpenRound: (id: string) => void;
  onReviewAttempt: (attempt: EightyAttempt) => void;
}

export interface SprintViewProps {
  /** In the selected range, newest first. Never empty. */
  rounds: readonly SprintRound[];
  dayStreak: number;
  onOpenRound: (id: string) => void;
}

export interface EightyViewProps {
  /** In the selected range, newest first. Never empty. */
  attempts: readonly EightyAttempt[];
  /** Every saved attempt. */
  allAttempts: readonly EightyAttempt[];
  onReviewAttempt: (attempt: EightyAttempt) => void;
  /** Deletes every saved attempt. Resolves to the number deleted, or null on failure. */
  onClearAttempts: () => Promise<number | null>;
}
