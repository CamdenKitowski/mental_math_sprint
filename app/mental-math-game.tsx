"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  DURATION_OPTIONS,
  DEFAULT_GAME_SETTINGS,
  OPERATIONS,
  OPERATION_LABELS,
  createAnswerLog,
  finalizeGameRun,
  generateProblem,
  getLeaderboardForDuration,
  parseIntegerAnswer,
  validateGameSettings,
  type AnswerLog,
  type DurationSeconds,
  type GameRun,
  type GameSettings,
  type Operation,
  type Problem,
} from "./game-domain";
import {
  loadRunsWithStatus,
  saveRun,
  type StorageLoadStatus,
} from "./game-storage";

type Phase = "setup" | "playing" | "results";
type RangeGroup = "addition" | "multiplication";
type RangeSide = "left" | "right";
type RangeBound = "min" | "max";

interface DraftRange {
  min: string;
  max: string;
}

interface SettingsDraft {
  duration: DurationSeconds;
  operations: Operation[];
  ranges: Record<RangeGroup, Record<RangeSide, DraftRange>>;
}

interface DraftValidation {
  settings: GameSettings | null;
  errors: string[];
}

const OPERATION_DETAILS: Record<Operation, string> = {
  addition: "Add two numbers from the ranges below.",
  subtraction: "Addition problems shown in reverse.",
  multiplication: "Multiply two numbers from the ranges below.",
  division: "Multiplication problems shown in reverse.",
};

const OPERATION_SPEECH: Record<Operation, string> = {
  addition: "plus",
  subtraction: "minus",
  multiplication: "times",
  division: "divided by",
};

const RANGE_OPERATION: Partial<Record<Operation, RangeGroup>> = {
  addition: "addition",
  multiplication: "multiplication",
};

function settingsToDraft(settings: GameSettings): SettingsDraft {
  const rangeToDraft = (range: { min: number; max: number }): DraftRange => ({
    min: String(range.min),
    max: String(range.max),
  });

  return {
    duration: settings.duration,
    operations: [...settings.operations],
    ranges: {
      addition: {
        left: rangeToDraft(settings.ranges.addition.left),
        right: rangeToDraft(settings.ranges.addition.right),
      },
      multiplication: {
        left: rangeToDraft(settings.ranges.multiplication.left),
        right: rangeToDraft(settings.ranges.multiplication.right),
      },
    },
  };
}

function parseDraftInteger(value: string): number | null {
  const normalized = value.trim();
  if (!/^[+-]?\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function validateDraft(draft: SettingsDraft): DraftValidation {
  const usesAdditionRanges =
    draft.operations.includes("addition") ||
    draft.operations.includes("subtraction");
  const usesMultiplicationRanges =
    draft.operations.includes("multiplication") ||
    draft.operations.includes("division");
  const values = {
    addition: {
      left: {
        min: parseDraftInteger(draft.ranges.addition.left.min),
        max: parseDraftInteger(draft.ranges.addition.left.max),
      },
      right: {
        min: parseDraftInteger(draft.ranges.addition.right.min),
        max: parseDraftInteger(draft.ranges.addition.right.max),
      },
    },
    multiplication: {
      left: {
        min: parseDraftInteger(draft.ranges.multiplication.left.min),
        max: parseDraftInteger(draft.ranges.multiplication.left.max),
      },
      right: {
        min: parseDraftInteger(draft.ranges.multiplication.right.min),
        max: parseDraftInteger(draft.ranges.multiplication.right.max),
      },
    },
  };

  const activeValues = [
    ...(usesAdditionRanges
      ? [
          values.addition.left.min,
          values.addition.left.max,
          values.addition.right.min,
          values.addition.right.max,
        ]
      : []),
    ...(usesMultiplicationRanges
      ? [
          values.multiplication.left.min,
          values.multiplication.left.max,
          values.multiplication.right.min,
          values.multiplication.right.max,
        ]
      : []),
  ];

  if (activeValues.some((value) => value === null)) {
    return {
      settings: null,
      errors: ["Use whole numbers within the safe integer range."],
    };
  }

  const settings: GameSettings = {
    duration: draft.duration,
    operations: [...draft.operations],
    ranges: {
      addition: usesAdditionRanges
        ? {
            left: {
              min: values.addition.left.min as number,
              max: values.addition.left.max as number,
            },
            right: {
              min: values.addition.right.min as number,
              max: values.addition.right.max as number,
            },
          }
        : DEFAULT_GAME_SETTINGS.ranges.addition,
      multiplication: usesMultiplicationRanges
        ? {
            left: {
              min: values.multiplication.left.min as number,
              max: values.multiplication.left.max as number,
            },
            right: {
              min: values.multiplication.right.min as number,
              max: values.multiplication.right.max as number,
            },
          }
        : DEFAULT_GAME_SETTINGS.ranges.multiplication,
    },
  };
  const validation = validateGameSettings(settings);
  return {
    settings: validation.valid ? settings : null,
    errors: [...validation.errors],
  };
}

function durationLabel(duration: DurationSeconds): string {
  if (duration < 60) return `${duration} seconds`;
  const minutes = duration / 60;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function compactDurationLabel(duration: DurationSeconds): string {
  return duration < 60 ? `${duration}s` : `${duration / 60}m`;
}

function durationAdjective(duration: DurationSeconds): string {
  return duration < 60 ? `${duration}-second` : `${duration / 60}-minute`;
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function settingsMayProduceNegativeAnswer(settings: GameSettings): boolean {
  const addition = settings.ranges.addition;
  const multiplication = settings.ranges.multiplication;
  const multiplicationProducts = [
    multiplication.left.min * multiplication.right.min,
    multiplication.left.min * multiplication.right.max,
    multiplication.left.max * multiplication.right.min,
    multiplication.left.max * multiplication.right.max,
  ];

  return (
    (settings.operations.includes("addition") &&
      addition.left.min + addition.right.min < 0) ||
    (settings.operations.includes("subtraction") && addition.right.min < 0) ||
    (settings.operations.includes("multiplication") &&
      Math.min(...multiplicationProducts) < 0) ||
    (settings.operations.includes("division") && multiplication.right.min < 0)
  );
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function formatResponseTime(milliseconds: number | null): string {
  if (milliseconds === null) return "—";
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

function formatRunDate(isoDate: string): string {
  const date = new Date(isoDate);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function getStorageNotice(
  status: StorageLoadStatus,
  rejectedCount: number,
): string | null {
  if (status === "unavailable") {
    return "The leaderboard is temporarily unavailable. New rounds will still work.";
  }
  if (status === "corrupt") {
    return "Saved rounds couldn’t be loaded. New rounds will still work.";
  }
  if (status === "recovered") {
    return rejectedCount > 0
      ? `History loaded, but ${rejectedCount} invalid ${rejectedCount === 1 ? "run was" : "runs were"} skipped.`
      : "Your saved history was updated to the latest format.";
  }
  return null;
}

function RangeEditor({
  group,
  value,
  disabled,
  onChange,
}: {
  group: RangeGroup;
  value: Record<RangeSide, DraftRange>;
  disabled: boolean;
  onChange: (
    group: RangeGroup,
    side: RangeSide,
    bound: RangeBound,
    value: string,
  ) => void;
}) {
  const groupLabel = group === "addition" ? "Addition" : "Multiplication";

  return (
    <div className="range-editor" aria-label={`${groupLabel} operand ranges`}>
      <span className="range-prefix">Range:</span>
      {(["left", "right"] as const).map((side, sideIndex) => (
        <span className="range-group" key={side}>
          <span aria-hidden="true">(</span>
          <label>
            <span className="visually-hidden">
              {groupLabel} {side} minimum
            </span>
            <input
              aria-label={`${groupLabel} ${side} minimum`}
              disabled={disabled}
              inputMode="text"
              onChange={(event) =>
                onChange(group, side, "min", event.target.value)
              }
              type="text"
              value={value[side].min}
            />
          </label>
          <span className="range-separator">to</span>
          <label>
            <span className="visually-hidden">
              {groupLabel} {side} maximum
            </span>
            <input
              aria-label={`${groupLabel} ${side} maximum`}
              disabled={disabled}
              inputMode="text"
              onChange={(event) =>
                onChange(group, side, "max", event.target.value)
              }
              type="text"
              value={value[side].max}
            />
          </label>
          <span aria-hidden="true">)</span>
          {sideIndex === 0 ? (
            <span className="range-operator" aria-hidden="true">
              {group === "addition" ? "+" : "×"}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

function ProblemLogTable({ logs }: { logs: readonly AnswerLog[] }) {
  return (
    <div className="table-wrap">
      <table className="problem-table">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Problem</th>
            <th scope="col">Your answer</th>
            <th scope="col">Answer</th>
            <th scope="col">Result</th>
            <th scope="col">Time</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log, index) => {
            const statusLabel =
              log.status === "correct"
                ? "Correct"
                : log.status === "incorrect"
                  ? "Incorrect"
                  : "Unanswered";
            return (
              <tr key={log.id} className={`status-${log.status}`}>
                <td data-label="#">{index + 1}</td>
                <td data-label="Problem" className="problem-expression">
                  {log.problem.prompt}
                </td>
                <td data-label="Your answer">{log.userAnswer ?? "—"}</td>
                <td data-label="Answer">{log.problem.answer}</td>
                <td data-label="Result">
                  <span className="status-label">
                    <span aria-hidden="true">
                      {log.status === "correct"
                        ? "✓"
                        : log.status === "incorrect"
                          ? "×"
                          : "—"}
                    </span>{" "}
                    {statusLabel}
                  </span>
                </td>
                <td data-label="Time">{formatResponseTime(log.responseTimeMs)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LeaderboardPanel({
  duration,
  historyNotice,
  onDurationChange,
  onViewRun,
  runs,
  viewedRunId,
}: {
  duration: DurationSeconds;
  historyNotice: string | null;
  onDurationChange: (duration: DurationSeconds) => void;
  onViewRun: (run: GameRun) => void;
  runs: readonly GameRun[];
  viewedRunId: string | null;
}) {
  const rankedRuns = getLeaderboardForDuration(runs, duration);

  return (
    <section className="setup-card leaderboard-card" aria-labelledby="leaderboard-title">
      <div className="section-heading leaderboard-heading">
        <div>
          <p className="section-kicker">Personal bests</p>
          <h2 id="leaderboard-title">Your leaderboard</h2>
        </div>
        <span className="selection-count">Saved on this device</span>
      </div>

      <div className="leaderboard-tabs" aria-label="Leaderboard duration">
        {DURATION_OPTIONS.map((option) => (
          <button
            aria-pressed={duration === option}
            className={
              duration === option ? "leaderboard-tab active" : "leaderboard-tab"
            }
            key={option}
            onClick={() => onDurationChange(option)}
            type="button"
          >
            {compactDurationLabel(option)}
          </button>
        ))}
      </div>

      {historyNotice ? (
        <p className="history-notice" role="status">
          {historyNotice}
        </p>
      ) : null}

      {rankedRuns.length === 0 ? (
        <div className="empty-state">
          <p>No completed {durationAdjective(duration)} rounds yet.</p>
          <span>Finish a round to add your first score.</span>
        </div>
      ) : (
        <div className="table-wrap leaderboard-table-wrap">
          <table className="leaderboard-table">
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Score</th>
                <th scope="col">Accuracy</th>
                <th scope="col">Attempted</th>
                <th scope="col">Completed</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rankedRuns.map((run, index) => (
                <tr
                  className={run.id === viewedRunId ? "viewing-run" : undefined}
                  key={run.id}
                >
                  <td data-label="Rank">#{index + 1}</td>
                  <td data-label="Score"><strong>{run.correctCount}</strong></td>
                  <td data-label="Accuracy">{formatPercent(run.accuracy)}</td>
                  <td data-label="Attempted">{run.attemptedCount}</td>
                  <td data-label="Completed">{formatRunDate(run.endedAt)}</td>
                  <td className="row-action">
                    <button onClick={() => onViewRun(run)} type="button">
                      {run.id === viewedRunId ? "Viewing" : "View log"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function MentalMathGame() {
  const [phase, setPhase] = useState<Phase>("setup");
  const [draft, setDraft] = useState<SettingsDraft>(() =>
    settingsToDraft(DEFAULT_GAME_SETTINGS),
  );
  const [currentProblem, setCurrentProblem] = useState<Problem | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<number>(
    DEFAULT_GAME_SETTINGS.duration,
  );
  const [answeredCount, setAnsweredCount] = useState(0);
  const [answerInputMode, setAnswerInputMode] = useState<"numeric" | "text">(
    "numeric",
  );
  const [runs, setRuns] = useState<GameRun[]>([]);
  const [viewedRun, setViewedRun] = useState<GameRun | null>(null);
  const [leaderboardDuration, setLeaderboardDuration] =
    useState<DurationSeconds>(DEFAULT_GAME_SETTINGS.duration);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const answerInputRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef("");
  const setupHeadingRef = useRef<HTMLHeadingElement>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const timerIdRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("setup");
  const activeSettingsRef = useRef<GameSettings | null>(null);
  const activeProblemRef = useRef<Problem | null>(null);
  const answerLogsRef = useRef<AnswerLog[]>([]);
  const startedAtMsRef = useRef(0);
  const problemStartedAtMsRef = useRef(0);
  const deadlineMsRef = useRef(0);
  const tenSecondAnnouncementRef = useRef(false);

  const draftValidation = useMemo(() => validateDraft(draft), [draft]);
  const selectedOperationCount = draft.operations.length;
  useEffect(() => {
    let cancelled = false;

    void loadRunsWithStatus().then((loaded) => {
      if (cancelled) return;
      setRuns(loaded.runs);
      setHistoryNotice(getStorageNotice(loaded.status, loaded.rejectedCount));
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase === "playing" && currentProblem) {
      answerInputRef.current?.focus();
    }
  }, [currentProblem, phase]);

  useEffect(() => {
    if (phase === "results" && viewedRun) {
      resultsHeadingRef.current?.focus();
    }
  }, [phase, viewedRun]);

  const finalizeRound = useCallback(() => {
    if (phaseRef.current !== "playing") return;

    phaseRef.current = "results";
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }

    const settings = activeSettingsRef.current;
    const finalProblem = activeProblemRef.current;
    if (!settings || !finalProblem) return;

    // The persisted run ends at its authoritative deadline, even when a
    // backgrounded tab delivers the timer callback a little late.
    const endedAtMs = startedAtMsRef.current + settings.duration * 1000;
    const run = finalizeGameRun(settings, answerLogsRef.current, {
      startedAtMs: startedAtMsRef.current,
      endedAtMs,
      finalProblem,
      finalProblemStartedAtMs: problemStartedAtMsRef.current,
    });

    setTimeRemaining(0);
    answerRef.current = "";
    setAnswer("");
    setAnswerError(null);
    setViewedRun(run);
    setLeaderboardDuration(run.duration);
    setPhase("results");
    setAnnouncement("Round complete. Your results are ready.");
    setRuns((previousRuns) =>
      [
        run,
        ...previousRuns.filter((previousRun) => previousRun.id !== run.id),
      ].slice(0, 200),
    );
    setHistoryNotice(null);

    void saveRun(run).then((saved) => {
      if (!saved) {
        setHistoryNotice(
          "This result is visible now, but it couldn’t be saved to the leaderboard.",
        );
      }
    });
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;

    const checkDeadline = () => {
      const millisecondsLeft = deadlineMsRef.current - performance.now();
      if (millisecondsLeft <= 0) {
        setTimeRemaining(0);
        finalizeRound();
        return;
      }

      const secondsLeft = Math.ceil(millisecondsLeft / 1000);
      setTimeRemaining(secondsLeft);
      if (secondsLeft <= 10 && !tenSecondAnnouncementRef.current) {
        tenSecondAnnouncementRef.current = true;
        setAnnouncement("10 seconds remaining.");
      }
    };

    checkDeadline();
    timerIdRef.current = window.setInterval(checkDeadline, 100);
    document.addEventListener("visibilitychange", checkDeadline);
    window.addEventListener("focus", checkDeadline);

    return () => {
      if (timerIdRef.current !== null) {
        window.clearInterval(timerIdRef.current);
        timerIdRef.current = null;
      }
      document.removeEventListener("visibilitychange", checkDeadline);
      window.removeEventListener("focus", checkDeadline);
    };
  }, [finalizeRound, phase]);

  const startRound = useCallback((settings: GameSettings) => {
    if (phaseRef.current === "playing") return;
    const validation = validateGameSettings(settings);
    if (!validation.valid) return;

    const firstProblem = generateProblem(settings);
    const startedAtMs = Date.now();

    activeSettingsRef.current = settings;
    activeProblemRef.current = firstProblem;
    answerLogsRef.current = [];
    startedAtMsRef.current = startedAtMs;
    problemStartedAtMsRef.current = startedAtMs;
    deadlineMsRef.current = performance.now() + settings.duration * 1000;
    tenSecondAnnouncementRef.current = false;
    phaseRef.current = "playing";

    setCurrentProblem(firstProblem);
    answerRef.current = "";
    setAnswer("");
    setAnswerError(null);
    setAnsweredCount(0);
    setAnswerInputMode(
      settingsMayProduceNegativeAnswer(settings) ? "text" : "numeric",
    );
    setTimeRemaining(settings.duration);
    setAnnouncement(`Round started. ${durationLabel(settings.duration)}.`);
    setPhase("playing");
  }, []);

  const handleSetupSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draftValidation.settings) startRound(draftValidation.settings);
  };

  const submitCurrentAnswer = () => {
    if (phaseRef.current !== "playing") return;
    if (performance.now() >= deadlineMsRef.current) {
      finalizeRound();
      return;
    }

    const submittedAnswer = answerRef.current;
    if (submittedAnswer.trim() === "") {
      answerInputRef.current?.focus();
      return;
    }
    if (parseIntegerAnswer(submittedAnswer) === null) {
      setAnswerError("Enter a whole number, then press Esc.");
      answerInputRef.current?.focus();
      return;
    }

    const problem = activeProblemRef.current;
    const settings = activeSettingsRef.current;
    if (!problem || !settings) return;

    const answeredAtMs = Date.now();
    const log = createAnswerLog(problem, submittedAnswer, {
      problemStartedAtMs: problemStartedAtMsRef.current,
      answeredAtMs,
    });
    const nextProblem = generateProblem(settings);

    answerLogsRef.current = [...answerLogsRef.current, log];
    activeProblemRef.current = nextProblem;
    problemStartedAtMsRef.current = answeredAtMs;
    answerRef.current = "";
    setAnsweredCount(answerLogsRef.current.length);
    setCurrentProblem(nextProblem);
    setAnswer("");
    setAnswerError(null);
  };

  const handleAnswerSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };

  const handleAnswerKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (event.nativeEvent.isComposing) return;
    submitCurrentAnswer();
  };

  const toggleOperation = (operation: Operation) => {
    setDraft((current) => {
      const selected = current.operations.includes(operation);
      return {
        ...current,
        operations: selected
          ? current.operations.filter((item) => item !== operation)
          : OPERATIONS.filter(
              (item) => item === operation || current.operations.includes(item),
            ),
      };
    });
  };

  const updateRange = (
    group: RangeGroup,
    side: RangeSide,
    bound: RangeBound,
    value: string,
  ) => {
    setDraft((current) => ({
      ...current,
      ranges: {
        ...current.ranges,
        [group]: {
          ...current.ranges[group],
          [side]: {
            ...current.ranges[group][side],
            [bound]: value,
          },
        },
      },
    }));
  };

  const playAgain = () => {
    if (viewedRun) startRound(viewedRun.settings);
  };

  const endRound = () => {
    if (phaseRef.current !== "playing") return;

    const settings = activeSettingsRef.current;
    phaseRef.current = "setup";
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }

    if (settings) setDraft(settingsToDraft(settings));
    activeSettingsRef.current = null;
    activeProblemRef.current = null;
    answerLogsRef.current = [];
    startedAtMsRef.current = 0;
    problemStartedAtMsRef.current = 0;
    deadlineMsRef.current = 0;
    tenSecondAnnouncementRef.current = false;
    answerRef.current = "";

    setCurrentProblem(null);
    setAnswer("");
    setAnswerError(null);
    setAnsweredCount(0);
    setTimeRemaining(settings?.duration ?? DEFAULT_GAME_SETTINGS.duration);
    setViewedRun(null);
    setPhase("setup");
    setAnnouncement("Round ended. Settings ready to edit.");
    window.requestAnimationFrame(() => setupHeadingRef.current?.focus());
  };

  const changeSettings = () => {
    const settings = viewedRun?.settings ?? activeSettingsRef.current;
    if (settings) setDraft(settingsToDraft(settings));
    phaseRef.current = "setup";
    setPhase("setup");
    setViewedRun(null);
    setAnnouncement("Settings ready to edit.");
    window.requestAnimationFrame(() => setupHeadingRef.current?.focus());
  };

  const viewSavedRun = (run: GameRun) => {
    phaseRef.current = "results";
    setViewedRun(run);
    setPhase("results");
  };

  if (phase === "playing" && currentProblem) {
    return (
      <main className="app-shell">
        <section className="setup-card game-card" aria-labelledby="game-title">
          <div className="game-toolbar">
            <div>
              <p className="eyebrow">Round in progress</p>
              <h1 id="game-title">Arithmetic Sprint</h1>
            </div>
            <div className="game-toolbar-actions">
              <button
                aria-label="End current round and return to settings"
                className="secondary-button end-round-button"
                onClick={endRound}
                type="button"
              >
                End round
              </button>
              <dl className="game-stats">
                <div>
                  <dt>Answered</dt>
                  <dd>{answeredCount}</dd>
                </div>
                <div className={timeRemaining <= 10 ? "timer urgent" : "timer"}>
                  <dt>Time left</dt>
                  <dd aria-label={`${timeRemaining} seconds remaining`}>
                    {formatCountdown(timeRemaining)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="problem-stage">
            <p className="problem-number">Problem {answeredCount + 1}</p>
            <p className="equation" key={currentProblem.id} aria-hidden="true">
              {currentProblem.prompt} =
            </p>
            <p className="visually-hidden" aria-live="polite" aria-atomic="true">
              Problem {answeredCount + 1}: {currentProblem.left}{" "}
              {OPERATION_SPEECH[currentProblem.operation]} {currentProblem.right}.
            </p>
            <form className="answer-form" onSubmit={handleAnswerSubmit}>
              <label htmlFor="answer-input">Your answer</label>
              <input
                ref={answerInputRef}
                id="answer-input"
                aria-describedby={answerError ? "answer-error answer-help" : "answer-help"}
                aria-invalid={answerError ? "true" : undefined}
                autoComplete="off"
                inputMode={answerInputMode}
                onChange={(event) => {
                  answerRef.current = event.target.value;
                  setAnswer(event.target.value);
                  if (answerError) setAnswerError(null);
                }}
                onKeyDown={handleAnswerKeyDown}
                spellCheck={false}
                type="text"
                value={answer}
              />
              <p id="answer-help" className="answer-help">
                Press <kbd>Esc</kbd> to submit and continue.
              </p>
              {answerError ? (
                <p id="answer-error" className="field-error" role="alert">
                  {answerError}
                </p>
              ) : null}
            </form>
          </div>
          <p className="visually-hidden" aria-live="polite">
            {announcement}
          </p>
        </section>
      </main>
    );
  }

  if (phase === "results" && viewedRun) {
    const isLatestRun = runs[0]?.id === viewedRun.id;
    return (
      <main className="app-shell results-shell">
        <div className="results-layout">
          <section className="setup-card results-card" aria-labelledby="results-title">
            <header className="results-header">
              <div>
                <p className="eyebrow">
                  {isLatestRun ? "Round complete" : "Saved round"}
                </p>
                <h1 id="results-title" ref={resultsHeadingRef} tabIndex={-1}>
                  {viewedRun.correctCount} correct
                </h1>
                <p>
                  {formatRunDate(viewedRun.endedAt)} ·{" "}
                  {durationLabel(viewedRun.duration)}
                </p>
              </div>
              <div className="results-actions">
                <button className="secondary-button" onClick={changeSettings} type="button">
                  Change settings
                </button>
                <button className="start-button" onClick={playAgain} type="button">
                  Play again <span aria-hidden="true">→</span>
                </button>
              </div>
            </header>

            <dl className="summary-grid" aria-label="Round summary">
              <div className="summary-stat featured">
                <dt>Correct</dt>
                <dd>{viewedRun.correctCount}</dd>
              </div>
              <div className="summary-stat">
                <dt>Attempted</dt>
                <dd>{viewedRun.attemptedCount}</dd>
              </div>
              <div className="summary-stat">
                <dt>Accuracy</dt>
                <dd>{formatPercent(viewedRun.accuracy)}</dd>
              </div>
              <div className="summary-stat">
                <dt>Avg. answer</dt>
                <dd>{formatResponseTime(viewedRun.averageResponseTimeMs)}</dd>
              </div>
            </dl>

            <section className="problem-log" aria-labelledby="problem-log-title">
              <div className="section-heading">
                <div>
                  <p className="section-kicker">Review</p>
                  <h2 id="problem-log-title">Problem log</h2>
                </div>
                <span className="selection-count">
                  {viewedRun.problemsSeen}{" "}
                  {viewedRun.problemsSeen === 1 ? "problem" : "problems"} seen
                </span>
              </div>
              <ProblemLogTable logs={viewedRun.logs} />
            </section>
          </section>

          <LeaderboardPanel
            duration={leaderboardDuration}
            historyNotice={historyNotice}
            onDurationChange={setLeaderboardDuration}
            onViewRun={viewSavedRun}
            runs={runs}
            viewedRunId={viewedRun.id}
          />
        </div>
        <p className="visually-hidden" aria-live="polite">
          {announcement}
        </p>
      </main>
    );
  }

  return (
    <main className="app-shell results-shell">
      <div className="results-layout setup-layout">
      <section className="setup-card" aria-labelledby="page-title">
        <header className="setup-header">
          <p className="eyebrow">Focused practice</p>
          <h1 id="page-title" ref={setupHeadingRef} tabIndex={-1}>
            Arithmetic Sprint
          </h1>
          <p>
            Pick your number ranges and pace, then solve as many problems as you
            can. You’ll review every answer after time runs out.
          </p>
        </header>

        <form onSubmit={handleSetupSubmit}>
          <fieldset className="settings-fieldset">
            <legend className="visually-hidden">Round settings</legend>
            <div className="section-heading">
              <div>
                <p className="section-kicker">Step 01</p>
                <h2>Choose your operations</h2>
              </div>
              <span className="selection-count">
                {selectedOperationCount} selected
              </span>
            </div>

            <div className="operation-grid">
              {OPERATIONS.map((operation, index) => {
                const selected = draft.operations.includes(operation);
                const rangeGroup = RANGE_OPERATION[operation];
                const rangeEnabled =
                  rangeGroup === "addition"
                    ? draft.operations.includes("addition") ||
                      draft.operations.includes("subtraction")
                    : draft.operations.includes("multiplication") ||
                      draft.operations.includes("division");
                return (
                  <div
                    className={`operation-card${selected ? " selected" : ""}${
                      rangeGroup && rangeEnabled ? " range-active" : ""
                    }`}
                    key={operation}
                  >
                    <label className="operation-toggle">
                      <input
                        checked={selected}
                        onChange={() => toggleOperation(operation)}
                        type="checkbox"
                      />
                      <span className="custom-check" aria-hidden="true">✓</span>
                      <span className="operation-copy">
                        <strong>{OPERATION_LABELS[operation]}</strong>
                        <small>{OPERATION_DETAILS[operation]}</small>
                      </span>
                    </label>
                    <span className="operation-number" aria-hidden="true">
                      0{index + 1}
                    </span>
                    {rangeGroup ? (
                      <RangeEditor
                        disabled={!rangeEnabled}
                        group={rangeGroup}
                        onChange={updateRange}
                        value={draft.ranges[rangeGroup]}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="section-heading timing-heading">
              <div>
                <p className="section-kicker">Step 02</p>
                <h2>Pick a round length</h2>
              </div>
            </div>

            <div className="duration-options" aria-label="Round length">
              {DURATION_OPTIONS.map((duration) => (
                <label
                  className={draft.duration === duration ? "duration active" : "duration"}
                  key={duration}
                >
                  <input
                    checked={draft.duration === duration}
                    name="duration"
                    onChange={() =>
                      setDraft((current) => ({ ...current, duration }))
                    }
                    type="radio"
                    value={duration}
                  />
                  <strong>{duration < 60 ? duration : duration / 60}</strong>
                  <span>{duration < 60 ? "sec" : "min"}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {draftValidation.errors.length > 0 ? (
            <div className="settings-errors" id="settings-errors" role="alert">
              {draftValidation.errors.map((error) => (
                <p key={error}>{error}</p>
              ))}
            </div>
          ) : null}

          {historyNotice ? (
            <p className="history-notice" role="status">
              {historyNotice}
            </p>
          ) : null}

          <div className="start-row">
            <p>
              <kbd>Esc</kbd> submits each answer
            </p>
            <button
              aria-describedby={draftValidation.errors.length > 0 ? "settings-errors" : undefined}
              className="start-button"
              disabled={!draftValidation.settings}
              type="submit"
            >
              Start {durationAdjective(draft.duration)} round{" "}
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </form>
      </section>
      <LeaderboardPanel
        duration={leaderboardDuration}
        historyNotice={historyNotice}
        onDurationChange={setLeaderboardDuration}
        onViewRun={viewSavedRun}
        runs={runs}
        viewedRunId={null}
      />
      </div>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </main>
  );
}
