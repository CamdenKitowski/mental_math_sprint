import type { ClearScope } from "../game-storage.ts";
import type { CategoryId } from "../categories.ts";
import type { EightyAttempt } from "../eighty/types.ts";
import type { DurationSeconds, Operation } from "../game-domain.ts";

/** Whose scores the dashboard shows. */
export type GameFilter = "sprint" | "eighty";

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
  /** "Classic, 2 min". */
  readonly label: string;
  /** Oldest first. */
  readonly rounds: readonly SprintRound[];
  readonly best: SprintRound;
  readonly latest: SprintRound;
  readonly averageScore: number;
}

/** Every length played in one category. */
export interface SprintCategory {
  readonly id: CategoryId;
  /** "Classic". */
  readonly label: string;
  /** Over all its lengths. */
  readonly roundCount: number;
  /** One per length, most played first. Never empty. */
  readonly brackets: readonly SprintBracket[];
}

export interface SprintViewProps {
  /** In the selected range, newest first. Never empty. */
  rounds: readonly SprintRound[];
  dayStreak: number;
  onOpenRound: (id: string) => void;
  /** Deletes the rounds in `scope`, or every one. Resolves to the number deleted, or null on failure. */
  onClearRounds: (scope?: ClearScope) => Promise<number | null>;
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
