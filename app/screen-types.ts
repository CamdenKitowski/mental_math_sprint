import type { KeyboardEvent, RefObject } from "react";
import type { CategoryId } from "./categories";
import type { ClearScope } from "./game-storage";
import type { DurationSeconds, GameRun, GameSettings, Problem } from "./game-domain";
import type { DraftValidation, SettingsDraft } from "./settings-draft";

/** Props for app/setup-screen.tsx (default export SetupScreen). */
export interface SetupScreenProps {
  draft: SettingsDraft;
  /** Replace the whole draft (presets, toggles, range edits, duration). */
  onDraftChange: (update: (current: SettingsDraft) => SettingsDraft) => void;
  validation: DraftValidation;
  practiceMode: boolean;
  onPracticeModeChange: (enabled: boolean) => void;
  historyNotice: string | null;
  /** Called with validated settings when the form is submitted. */
  onStart: (settings: GameSettings) => void;
  /** Attach to the page <h1>; it receives focus when returning to setup. */
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/** Shown briefly after each answer when practice mode is on. */
export interface AnswerFeedback {
  /** Unique per answer; use as a React key so the animation replays. */
  id: string;
  correct: boolean;
  /** The correct answer to the problem just submitted. */
  answer: number;
}

/** Props for app/game-screen.tsx (default export GameScreen). */
export interface GameScreenProps {
  /** Changes every time a new round's clock starts; key timer animations on it. */
  roundId: number;
  duration: DurationSeconds;
  /** Category of the round being played (from app/categories.ts). */
  categoryId: CategoryId;
  /** Whole seconds left. */
  timeRemaining: number;
  answeredCount: number;
  problem: Problem;
  answer: string;
  onAnswerChange: (value: string) => void;
  answerError: string | null;
  answerInputMode: "numeric" | "text";
  inputRef: RefObject<HTMLInputElement | null>;
  /** Handles Esc-to-submit. Attach to the answer input's onKeyDown. */
  onAnswerKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onEndRound: () => void;
  practiceMode: boolean;
  feedback: AnswerFeedback | null;
}

/** Props for app/results-screen.tsx (default export ResultsScreen). */
export interface ResultsScreenProps {
  run: GameRun;
  /** Every saved run on this device (all durations), newest first. Includes `run`. */
  runs: readonly GameRun[];
  /** True when `run` was just played, false when viewing a saved run. */
  isLatestRun: boolean;
  /** Attach to the results <h1> (tabIndex -1); it receives focus on open. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  onChangeSettings: () => void;
  onPlayAgain: () => void;
}

/** Props for app/leaderboard-panel.tsx (default export LeaderboardPanel). */
export interface LeaderboardPanelProps {
  /** Rankings are per category *and* round length. */
  category: CategoryId;
  onCategoryChange: (category: CategoryId) => void;
  duration: DurationSeconds;
  historyNotice: string | null;
  onDurationChange: (duration: DurationSeconds) => void;
  /**
   * Permanently deletes runs on the server: everything when `scope` is
   * omitted, otherwise the whole bracket (category + duration). Resolves to
   * the number of rounds deleted, or null on failure. Confirm with the player first.
   */
  onClearHistory: (scope?: ClearScope) => Promise<number | null>;
  onViewRun: (run: GameRun) => void;
  /** Every saved run on this device (all durations), newest first. */
  runs: readonly GameRun[];
  viewedRunId: string | null;
}
