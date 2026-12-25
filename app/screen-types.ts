import type { KeyboardEvent, RefObject } from "react";
import type { CategoryId } from "./categories";
import type { ClearScope } from "./game-storage";
import type { DurationSeconds, GameRun, GameSettings, Problem } from "./game-domain";
import type { MissedEntry, MissedSection } from "./missed-problems";
import type { DraftValidation, SettingsDraft } from "./settings-draft";

/** Props for app/missed-screen.tsx (default export MissedScreen). */
export interface MissedScreenProps {
  /** Every wrong answer on record, in any order. */
  entries: readonly MissedEntry[];
  section: MissedSection;
  onSectionChange: (section: MissedSection) => void;
  duration: DurationSeconds;
  onDurationChange: (duration: DurationSeconds) => void;
  onStart: (section: MissedSection, duration: DurationSeconds) => void;
}

/** Props for app/setup-screen.tsx (default export SetupScreen). */
export interface SetupScreenProps {
  draft: SettingsDraft;
  /** Replace the whole draft (presets, toggles, range edits, duration). */
  onDraftChange: (update: (current: SettingsDraft) => SettingsDraft) => void;
  validation: DraftValidation;
  historyNotice: string | null;
  /** Called with validated settings when the form is submitted. */
  onStart: (settings: GameSettings) => void;
}

/** Outcome of the answer just given: "Right" flies past, "Wrong" shatters. */
export interface AnswerFeedback {
  /** Unique per answer, so the effect plays every time. */
  id: string;
  correct: boolean;
}

/** Props for app/game-screen.tsx (default export GameScreen). */
export interface GameScreenProps {
  duration: DurationSeconds;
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
  /** The Submit button; same as Esc. */
  onSubmit: () => void;
  onEndRound: () => void;
  feedback: AnswerFeedback | null;
}

/** Props for app/results-screen.tsx (default export ResultsScreen). */
export interface ResultsScreenProps {
  run: GameRun;
  /** Every saved run on this device (all durations), newest first. Includes `run`. */
  runs: readonly GameRun[];
  /** True when `run` was just played, false when viewing a saved run. */
  isLatestRun: boolean;
  /** Shown when the round could not be saved. */
  historyNotice: string | null;
  onChangeSettings: () => void;
  onPlayAgain: () => void;
}

/** Props for app/scores-screen.tsx (default export ScoresScreen). */
export interface ScoresScreenProps {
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
  /** Every saved run on this device (all durations), newest first. */
  runs: readonly GameRun[];
}
