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
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  generateProblem,
  parseIntegerAnswer,
  validateGameSettings,
  type AnswerLog,
  type DurationSeconds,
  type GameSettings,
  type Problem,
} from "./game-domain";
import { getCategoryForSettings, getRunCategory, type CategoryId } from "./categories";
import { useFocusMode } from "./focus-mode";
import { durationLabel } from "./format";
import GameScreen from "./game-screen";
import MissedScreen from "./missed-screen";
import {
  createProblemDealer,
  missedRoundProblems,
  type MissedSection,
} from "./missed-problems";
import { useNav } from "./nav";
import { loadLastSettings, saveLastSettings } from "./preferences";
import ResultsScreen from "./results-screen";
import type { AnswerFeedback } from "./screen-types";
import {
  settingsMayProduceNegativeAnswer,
  settingsToDraft,
  validateDraft,
  type SettingsDraft,
} from "./settings-draft";
import ScoresScreen from "./scores-screen";
import SetupScreen from "./setup-screen";
import { useSprintStore } from "./sprint-store";

type Phase = "idle" | "playing";

export default function MentalMathGame() {
  const { route, navigate } = useNav();
  const { runs, missedEntries, notice, viewedRun, latestRunId, viewRun, finishRun, clear } =
    useSprintStore();
  const [phase, setPhase] = useState<Phase>("idle");
  const [draft, setDraft] = useState<SettingsDraft>(() =>
    settingsToDraft(DEFAULT_GAME_SETTINGS),
  );
  const [roundId, setRoundId] = useState(0);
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
  const [missedSection, setMissedSection] = useState<MissedSection>("all");
  const [missedDuration, setMissedDuration] = useState<DurationSeconds>(
    DEFAULT_GAME_SETTINGS.duration,
  );
  const [leaderboardDuration, setLeaderboardDuration] =
    useState<DurationSeconds>(DEFAULT_GAME_SETTINGS.duration);
  const [leaderboardCategory, setLeaderboardCategory] =
    useState<CategoryId>("classic");
  const [announcement, setAnnouncement] = useState("");

  const answerInputRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef("");
  const timerIdRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const activeSettingsRef = useRef<GameSettings | null>(null);
  const activeProblemRef = useRef<Problem | null>(null);
  const answerLogsRef = useRef<AnswerLog[]>([]);
  /** Supplies the round's next problem: newly generated, or from the missed log. */
  const nextProblemRef = useRef<(() => Problem) | null>(null);
  const startedAtMsRef = useRef(0);
  const problemStartedAtMsRef = useRef(0);
  const deadlineMsRef = useRef(0);
  const tenSecondAnnouncementRef = useRef(false);

  const draftValidation = useMemo(() => validateDraft(draft), [draft]);

  // Hide the tab bar while the clock is running.
  useFocusMode("sprint", phase === "playing");

  useEffect(() => {
    let cancelled = false;

    // Preferences live in localStorage, which the server render can't see, so
    // they are applied after hydration.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const lastSettings = loadLastSettings();
      if (lastSettings) {
        setDraft(settingsToDraft(lastSettings));
        setLeaderboardDuration(lastSettings.duration);
        setMissedDuration(lastSettings.duration);
        setLeaderboardCategory(getCategoryForSettings(lastSettings).id);
      }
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

  const finalizeRound = useCallback(() => {
    if (phaseRef.current !== "playing") return;

    phaseRef.current = "idle";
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
    setLeaderboardDuration(run.duration);
    setLeaderboardCategory(getRunCategory(run).id);
    setPhase("idle");
    setAnnouncement("Round complete. Your results are ready.");
    // Back can change the page behind a running round; its results are on Sprint.
    navigate("sprint");
    finishRun(run);
  }, [finishRun, navigate]);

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

  /** Pass `missedProblems` to play those instead of generating new ones. */
  const startRound = useCallback((settings: GameSettings, missedProblems?: readonly Problem[]) => {
    if (phaseRef.current === "playing") return;
    if (!validateGameSettings(settings).valid) return;

    const nextProblem = missedProblems
      ? createProblemDealer(missedProblems)
      : () => generateProblem(settings);
    const firstProblem = nextProblem();
    const startedAtMs = Date.now();

    if (!missedProblems) saveLastSettings(settings);
    nextProblemRef.current = nextProblem;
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
      (
        missedProblems
          ? missedProblems.some((problem) => problem.answer < 0)
          : settingsMayProduceNegativeAnswer(settings)
      )
        ? "text"
        : "numeric",
    );
    setRoundId((id) => id + 1);
    setRoundDuration(settings.duration);
    setTimeRemaining(settings.duration);
    setAnnouncement(`Round started. ${durationLabel(settings.duration)}.`);
    setPhase("playing");
    // The round and its results belong to the Sprint page, wherever it began.
    navigate("sprint");
  }, [navigate]);

  const startMissedRound = (
    section: MissedSection,
    duration: DurationSeconds,
    fallback: readonly Problem[] = [],
  ) => {
    const missed = missedRoundProblems(missedEntries, section);
    const problems = missed.length > 0 ? missed : fallback;
    if (problems.length === 0) return;
    setMissedSection(section);
    setMissedDuration(duration);
    startRound({ ...cloneDefaultSettings(), duration, missed: section }, problems);
  };

  /** Puts a round's settings back in the form; missed rounds have none to restore. */
  const restoreDraft = (settings: GameSettings | null | undefined) => {
    if (settings && settings.missed === undefined) setDraft(settingsToDraft(settings));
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
      setAnswerError("Type a whole number first.");
      answerInputRef.current?.focus();
      return;
    }

    const problem = activeProblemRef.current;
    const getNextProblem = nextProblemRef.current;
    if (!problem || !getNextProblem) return;

    const answeredAtMs = Date.now();
    const log = createAnswerLog(problem, submittedAnswer, {
      problemStartedAtMs: problemStartedAtMsRef.current,
      answeredAtMs,
    });
    const nextProblem = getNextProblem();

    answerLogsRef.current = [...answerLogsRef.current, log];
    activeProblemRef.current = nextProblem;
    problemStartedAtMsRef.current = answeredAtMs;
    answerRef.current = "";
    setAnsweredCount(answerLogsRef.current.length);
    setCurrentProblem(nextProblem);
    setAnswer("");
    setAnswerError(null);
    setFeedback({ id: log.id, correct: log.status === "correct" });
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

  const playAgain = () => {
    if (!viewedRun) return;
    const { settings, logs } = viewedRun;
    if (settings.missed === undefined) {
      startRound(settings);
      return;
    }
    // Use the log as it is now; if it has been cleared, repeat this round's problems.
    startMissedRound(
      settings.missed as MissedSection,
      settings.duration,
      logs.map((log) => log.problem),
    );
  };

  const endRound = () => {
    if (phaseRef.current !== "playing") return;

    const settings = activeSettingsRef.current;
    phaseRef.current = "idle";
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }

    restoreDraft(settings);
    nextProblemRef.current = null;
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
    viewRun(null);
    navigate("sprint");
    setPhase("idle");
    setAnnouncement("Round ended. Settings ready to edit.");
  };

  const changeSettings = () => {
    restoreDraft(viewedRun?.settings);
    viewRun(null);
    setAnnouncement("Settings ready to edit.");
  };

  let screen: ReactNode = null;
  if (phase === "playing" && currentProblem) {
    screen = (
      <GameScreen
        answer={answer}
        answerError={answerError}
        answerInputMode={answerInputMode}
        answeredCount={answeredCount}
        duration={roundDuration}
        feedback={feedback}
        inputRef={answerInputRef}
        key={roundId}
        onAnswerChange={handleAnswerChange}
        onAnswerKeyDown={handleAnswerKeyDown}
        onEndRound={endRound}
        onSubmit={submitCurrentAnswer}
        problem={currentProblem}
        timeRemaining={timeRemaining}
      />
    );
  } else if (route === "scores") {
    screen = (
      <ScoresScreen
        category={leaderboardCategory}
        duration={leaderboardDuration}
        historyNotice={notice}
        onCategoryChange={setLeaderboardCategory}
        onClearHistory={clear}
        onDurationChange={setLeaderboardDuration}
        runs={runs}
      />
    );
  } else if (route === "missed") {
    screen = (
      <MissedScreen
        duration={missedDuration}
        entries={missedEntries}
        onDurationChange={setMissedDuration}
        onSectionChange={setMissedSection}
        onStart={startMissedRound}
        section={missedSection}
      />
    );
  } else if (route === "sprint" && viewedRun) {
    screen = (
      <ResultsScreen
        historyNotice={notice}
        isLatestRun={latestRunId === viewedRun.id}
        key={viewedRun.id}
        onChangeSettings={changeSettings}
        onPlayAgain={playAgain}
        run={viewedRun}
        runs={runs}
      />
    );
  } else if (route === "sprint") {
    screen = (
      <SetupScreen
        draft={draft}
        historyNotice={notice}
        onDraftChange={setDraft}
        onStart={startRound}
        validation={draftValidation}
      />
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
