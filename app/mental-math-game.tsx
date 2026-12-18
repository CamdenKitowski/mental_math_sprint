"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  DEFAULT_GAME_SETTINGS,
  createAnswerLog,
  finalizeGameRun,
  generateProblem,
  parseIntegerAnswer,
  validateGameSettings,
  type AnswerLog,
  type DurationSeconds,
  type GameRun,
  type GameSettings,
  type Problem,
} from "./game-domain";
import { getCategoryForSettings, getRunCategory, type CategoryId } from "./categories";
import {
  clearRuns,
  loadRunsWithStatus,
  normalizeRuns,
  saveRun,
  type ClearScope,
  type StorageLoadStatus,
} from "./game-storage";
import { durationLabel } from "./format";
import GameScreen from "./game-screen";
import LeaderboardPanel from "./leaderboard-panel";
import {
  loadLastSettings,
  loadPracticeMode,
  saveLastSettings,
  savePracticeMode,
} from "./preferences";
import ResultsScreen from "./results-screen";
import type { AnswerFeedback } from "./screen-types";
import {
  settingsMayProduceNegativeAnswer,
  settingsToDraft,
  validateDraft,
  type SettingsDraft,
} from "./settings-draft";
import SetupScreen from "./setup-screen";

type Phase = "setup" | "playing" | "results";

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

export default function MentalMathGame() {
  const [phase, setPhase] = useState<Phase>("setup");
  const [draft, setDraft] = useState<SettingsDraft>(() =>
    settingsToDraft(DEFAULT_GAME_SETTINGS),
  );
  const [practiceMode, setPracticeMode] = useState(false);
  const [roundId, setRoundId] = useState(0);
  const [roundCategory, setRoundCategory] = useState<CategoryId>("classic");
  const [roundDuration, setRoundDuration] = useState<DurationSeconds>(
    DEFAULT_GAME_SETTINGS.duration,
  );
  const [currentProblem, setCurrentProblem] = useState<Problem | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<number>(
    DEFAULT_GAME_SETTINGS.duration,
  );
  const [answeredCount, setAnsweredCount] = useState(0);
  const [answerInputMode, setAnswerInputMode] = useState<"numeric" | "text">(
    "numeric",
  );
  const [runs, setRuns] = useState<GameRun[]>([]);
  const [viewedRun, setViewedRun] = useState<GameRun | null>(null);
  /** The run just played this session, so its results read "Round complete". */
  const [latestRunId, setLatestRunId] = useState<string | null>(null);
  const [leaderboardDuration, setLeaderboardDuration] =
    useState<DurationSeconds>(DEFAULT_GAME_SETTINGS.duration);
  const [leaderboardCategory, setLeaderboardCategory] =
    useState<CategoryId>("classic");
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
  /** Set once history is cleared, so a slow initial load can't restore it. */
  const historyClearedRef = useRef(false);

  const draftValidation = useMemo(() => validateDraft(draft), [draft]);

  useEffect(() => {
    let cancelled = false;

    // Preferences live in localStorage, which the server render can't see, so
    // they are applied after hydration alongside the leaderboard load.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const lastSettings = loadLastSettings();
      if (lastSettings) {
        setDraft(settingsToDraft(lastSettings));
        setLeaderboardDuration(lastSettings.duration);
        setLeaderboardCategory(getCategoryForSettings(lastSettings).id);
      }
      setPracticeMode(loadPracticeMode());
    });

    void loadRunsWithStatus().then((loaded) => {
      if (cancelled || historyClearedRef.current) return;
      // Merge rather than replace: a round may have finished before this
      // (possibly slow) first load came back.
      setRuns((previousRuns) => normalizeRuns([...previousRuns, ...loaded.runs]).runs);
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
    setFeedback(null);
    setViewedRun(run);
    setLeaderboardDuration(run.duration);
    setLeaderboardCategory(getRunCategory(run).id);
    setPhase("results");
    setAnnouncement("Round complete. Your results are ready.");
    setLatestRunId(run.id);
    setRuns((previousRuns) => normalizeRuns([run, ...previousRuns]).runs);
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
    if (!validateGameSettings(settings).valid) return;

    const firstProblem = generateProblem(settings);
    const startedAtMs = Date.now();

    saveLastSettings(settings);
    activeSettingsRef.current = settings;
    activeProblemRef.current = firstProblem;
    answerLogsRef.current = [];
    startedAtMsRef.current = startedAtMs;
    problemStartedAtMsRef.current = startedAtMs;
    deadlineMsRef.current = performance.now() + settings.duration * 1000;
    tenSecondAnnouncementRef.current = false;
    phaseRef.current = "playing";

    answerRef.current = "";
    setCurrentProblem(firstProblem);
    setAnswer("");
    setAnswerError(null);
    setFeedback(null);
    setAnsweredCount(0);
    setAnswerInputMode(
      settingsMayProduceNegativeAnswer(settings) ? "text" : "numeric",
    );
    setRoundId((id) => id + 1);
    setRoundCategory(getCategoryForSettings(settings).id);
    setRoundDuration(settings.duration);
    setTimeRemaining(settings.duration);
    setAnnouncement(`Round started. ${durationLabel(settings.duration)}.`);
    setPhase("playing");
  }, []);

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
    if (practiceMode) {
      setFeedback({
        id: log.id,
        correct: log.status === "correct",
        answer: problem.answer,
      });
    }
  };

  const handleAnswerKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (event.nativeEvent.isComposing) return;
    submitCurrentAnswer();
  };

  const handleAnswerChange = (value: string) => {
    answerRef.current = value;
    setAnswer(value);
    if (answerError) setAnswerError(null);
  };

  const handlePracticeModeChange = (enabled: boolean) => {
    setPracticeMode(enabled);
    savePracticeMode(enabled);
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
    setFeedback(null);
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

  /**
   * Deletes saved runs on the server: everything, or one leaderboard bracket.
   * The leaderboard asks the player to confirm first and announces the result.
   */
  const clearHistory = async (scope?: ClearScope): Promise<number | null> => {
    const deleted = await clearRuns(scope);
    if (deleted === null) return null;

    historyClearedRef.current = true;
    const inScope = (run: GameRun) =>
      !scope ||
      (run.duration === scope.duration && getRunCategory(run).id === scope.categoryId);
    setRuns((previousRuns) => previousRuns.filter((run) => !inScope(run)));
    setHistoryNotice(null);

    // A deleted run can't stay open on the results screen.
    if (phaseRef.current === "results" && viewedRun && inScope(viewedRun)) {
      phaseRef.current = "setup";
      setDraft(settingsToDraft(viewedRun.settings));
      setViewedRun(null);
      setPhase("setup");
    }
    return deleted;
  };

  const leaderboard = (
    <LeaderboardPanel
      category={leaderboardCategory}
      duration={leaderboardDuration}
      historyNotice={historyNotice}
      onCategoryChange={setLeaderboardCategory}
      onClearHistory={clearHistory}
      onDurationChange={setLeaderboardDuration}
      onViewRun={viewSavedRun}
      runs={runs}
      viewedRunId={phase === "results" && viewedRun ? viewedRun.id : null}
    />
  );

  let screen: ReactNode;
  if (phase === "playing" && currentProblem) {
    screen = (
      <GameScreen
        answer={answer}
        answerError={answerError}
        answerInputMode={answerInputMode}
        answeredCount={answeredCount}
        categoryId={roundCategory}
        duration={roundDuration}
        feedback={feedback}
        inputRef={answerInputRef}
        onAnswerChange={handleAnswerChange}
        onAnswerKeyDown={handleAnswerKeyDown}
        onEndRound={endRound}
        practiceMode={practiceMode}
        problem={currentProblem}
        roundId={roundId}
        timeRemaining={timeRemaining}
      />
    );
  } else if (phase === "results" && viewedRun) {
    screen = (
      <main className="app-shell results-shell">
        <div className="results-layout">
          <ResultsScreen
            headingRef={resultsHeadingRef}
            isLatestRun={latestRunId === viewedRun.id}
            onChangeSettings={changeSettings}
            onPlayAgain={playAgain}
            run={viewedRun}
            runs={runs}
          />
          {leaderboard}
        </div>
      </main>
    );
  } else {
    screen = (
      <main className="app-shell results-shell">
        <div className="results-layout setup-layout">
          <SetupScreen
            draft={draft}
            headingRef={setupHeadingRef}
            historyNotice={historyNotice}
            onDraftChange={setDraft}
            onPracticeModeChange={handlePracticeModeChange}
            onStart={startRound}
            practiceMode={practiceMode}
            validation={draftValidation}
          />
          {leaderboard}
        </div>
      </main>
    );
  }

  return (
    <>
      {screen}
      {/* One live region for every phase, so announcements made while the
          screen changes (like a round starting) are still read out. */}
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
