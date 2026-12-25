"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useFocusMode } from "../focus-mode";
import { useNav } from "../nav";
import AttemptResults from "./attempt-results";
import { createAnswer, finalizeAttempt, generateQuiz } from "./domain";
import IntroScreen from "./intro-screen";
import QuizScreen, { type AnswerFlash } from "./quiz-screen";
import { loadEightySettings, saveEightySettings } from "./storage";
import {
  DEFAULT_EIGHTY_SETTINGS,
  EIGHTY_DURATION_MS,
  EIGHTY_DURATION_SECONDS,
  type EightyAnswer,
  type EightyAttempt,
  type EightyEndReason,
  type EightyModeProps,
  type EightyQuestion,
  type EightySettings,
} from "./types";

type Phase = "intro" | "playing" | "results";

/**
 * Input this soon after the previous answer is dropped: nobody reads a new
 * question that fast, but a double click or double tap lands inside it.
 */
const MIN_ANSWER_GAP_MS = 200;

const OPTION_KEY = /^[1-4]$/;
const OPTION_CODE = /^(?:Digit|Numpad)([1-4])$/;
const SKIP_CODE = /^(?:Digit|Numpad)0$/;

/** 0–3 for the keys 1–4 on the main row or the numpad, else null. */
function optionIndexForKey(event: KeyboardEvent): number | null {
  if (OPTION_KEY.test(event.key)) return Number(event.key) - 1;
  const match = OPTION_CODE.exec(event.code);
  return match ? Number(match[1]) - 1 : null;
}

function isSkipKey(event: KeyboardEvent): boolean {
  return event.key === "s" || event.key === "S" || event.key === "0" || SKIP_CODE.test(event.code);
}

function stopTimer(timerIdRef: { current: number | null }): void {
  if (timerIdRef.current !== null) {
    window.clearInterval(timerIdRef.current);
    timerIdRef.current = null;
  }
}

export default function EightyMode({
  attempts,
  onAttemptFinished,
  active,
  loading,
  notice,
  reviewAttempt,
  onReviewClose,
  onOpenDashboard,
}: EightyModeProps) {
  const { navigate } = useNav();
  const [phase, setPhase] = useState<Phase>("intro");
  const [settings, setSettings] = useState<EightySettings>(DEFAULT_EIGHTY_SETTINGS);
  const [questions, setQuestions] = useState<readonly EightyQuestion[]>([]);
  /** The settings the running quiz was started with. */
  const [quizSettings, setQuizSettings] = useState<EightySettings>(DEFAULT_EIGHTY_SETTINGS);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState<number>(EIGHTY_DURATION_SECONDS);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  /** The last answer's outcome; null after a skip. */
  const [answerFlash, setAnswerFlash] = useState<AnswerFlash | null>(null);
  /** The attempt just played this session. */
  const [latestAttempt, setLatestAttempt] = useState<EightyAttempt | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const timerIdRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("intro");
  const questionsRef = useRef<readonly EightyQuestion[]>([]);
  const answersRef = useRef<EightyAnswer[]>([]);
  const questionIndexRef = useRef(0);
  const quizSettingsRef = useRef<EightySettings>(DEFAULT_EIGHTY_SETTINGS);
  const confirmingEndRef = useRef(false);
  const startedAtMsRef = useRef(0);
  const questionStartedAtMsRef = useRef(0);
  const deadlineMsRef = useRef(0);
  /** performance.now() when the current question appeared. */
  const questionShownAtRef = useRef(0);
  const minuteAnnouncementRef = useRef(false);
  const tenSecondAnnouncementRef = useRef(false);
  const onAttemptFinishedRef = useRef(onAttemptFinished);

  // Hide the top bar while the clock is running.
  useFocusMode("eighty", phase === "playing");

  useEffect(() => {
    onAttemptFinishedRef.current = onAttemptFinished;
  }, [onAttemptFinished]);

  useEffect(() => {
    let cancelled = false;
    // Settings live in localStorage, which the server render can't see, so
    // they are applied after hydration.
    void Promise.resolve().then(() => {
      if (!cancelled) setSettings(loadEightySettings());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const finalizeQuiz = useCallback((reason: EightyEndReason) => {
    if (phaseRef.current !== "playing") return;

    phaseRef.current = "results";
    confirmingEndRef.current = false;
    stopTimer(timerIdRef);

    // A timed-out attempt ends at its deadline, even when a backgrounded tab
    // delivers the timer callback late.
    const startedAtMs = startedAtMsRef.current;
    const deadlineAtMs = startedAtMs + EIGHTY_DURATION_MS;
    const endedAtMs = reason === "time-up" ? deadlineAtMs : Math.min(Date.now(), deadlineAtMs);
    const attempt = finalizeAttempt(questionsRef.current, answersRef.current, {
      settings: quizSettingsRef.current,
      startedAtMs,
      endedAtMs,
    });

    // Back during the quiz changes the address but not the screen, so the
    // results would never show.
    navigate("eighty");
    if (reason === "time-up") setTimeRemaining(0);
    setConfirmingEnd(false);
    setLatestAttempt(attempt);
    setPhase("results");
    setAnnouncement(
      reason === "time-up"
        ? "Time. Your results are ready."
        : "All 80 done. Your results are ready.",
    );
    onAttemptFinishedRef.current(attempt);
  }, [navigate]);

  useEffect(() => {
    if (phase !== "playing") return;

    const checkDeadline = () => {
      const millisecondsLeft = deadlineMsRef.current - performance.now();
      if (millisecondsLeft <= 0) {
        finalizeQuiz("time-up");
        return;
      }

      const secondsLeft = Math.ceil(millisecondsLeft / 1000);
      setTimeRemaining(secondsLeft);
      if (secondsLeft <= 10) {
        if (!tenSecondAnnouncementRef.current) {
          tenSecondAnnouncementRef.current = true;
          minuteAnnouncementRef.current = true;
          setAnnouncement("10 seconds remaining.");
        }
      } else if (secondsLeft <= 60 && !minuteAnnouncementRef.current) {
        minuteAnnouncementRef.current = true;
        setAnnouncement("1 minute remaining.");
      }
    };

    checkDeadline();
    timerIdRef.current = window.setInterval(checkDeadline, 100);
    document.addEventListener("visibilitychange", checkDeadline);
    window.addEventListener("focus", checkDeadline);

    return () => {
      stopTimer(timerIdRef);
      document.removeEventListener("visibilitychange", checkDeadline);
      window.removeEventListener("focus", checkDeadline);
    };
  }, [finalizeQuiz, phase]);

  /** Records an option (0–3) or a skip (null) and moves to the next question. */
  const submitAnswer = useCallback(
    (selectedIndex: number | null) => {
      if (phaseRef.current !== "playing" || confirmingEndRef.current) return;
      if (performance.now() >= deadlineMsRef.current) {
        finalizeQuiz("time-up");
        return;
      }

      const question = questionsRef.current[questionIndexRef.current];
      if (!question) return;
      if (selectedIndex === null) {
        if (!quizSettingsRef.current.allowSkip) return;
      } else if (selectedIndex < 0 || selectedIndex >= question.options.length) {
        return;
      }

      const now = performance.now();
      if (now - questionShownAtRef.current < MIN_ANSWER_GAP_MS) return;
      questionShownAtRef.current = now;

      const answeredAtMs = Date.now();

      const answer = createAnswer(question, selectedIndex, {
        attemptStartedAtMs: startedAtMsRef.current,
        questionStartedAtMs: questionStartedAtMsRef.current,
        answeredAtMs,
      });
      answersRef.current = [...answersRef.current, answer];
      questionStartedAtMsRef.current = answeredAtMs;
      setAnswerFlash(
        selectedIndex === null
          ? null
          : {
              id: answersRef.current.length,
              correct: answer.status === "correct",
              question,
              selectedIndex,
            },
      );

      const nextIndex = questionIndexRef.current + 1;
      if (nextIndex >= questionsRef.current.length) {
        finalizeQuiz("completed");
        return;
      }
      questionIndexRef.current = nextIndex;
      setQuestionIndex(nextIndex);
    },
    [finalizeQuiz],
  );

  const requestEnd = () => {
    if (phaseRef.current !== "playing") return;
    confirmingEndRef.current = true;
    setConfirmingEnd(true);
  };

  const cancelEnd = () => {
    confirmingEndRef.current = false;
    setConfirmingEnd(false);
  };

  // The component stays mounted while another page is open, so the keys are
  // only bound while a quiz is running.
  useEffect(() => {
    if (phase !== "playing") return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (confirmingEndRef.current) return;

      const optionIndex = optionIndexForKey(event);
      if (optionIndex !== null) {
        event.preventDefault();
        submitAnswer(optionIndex);
      } else if (quizSettingsRef.current.allowSkip && isSkipKey(event)) {
        event.preventDefault();
        submitAnswer(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [phase, submitAnswer]);

  const startQuiz = () => {
    if (phaseRef.current === "playing") return;

    const quiz = generateQuiz();
    if (quiz.length === 0) return;
    const startedAtMs = Date.now();

    questionsRef.current = quiz;
    answersRef.current = [];
    questionIndexRef.current = 0;
    quizSettingsRef.current = settings;
    confirmingEndRef.current = false;
    startedAtMsRef.current = startedAtMs;
    questionStartedAtMsRef.current = startedAtMs;
    questionShownAtRef.current = performance.now();
    deadlineMsRef.current = questionShownAtRef.current + EIGHTY_DURATION_MS;
    minuteAnnouncementRef.current = false;
    tenSecondAnnouncementRef.current = false;
    phaseRef.current = "playing";

    if (reviewAttempt) onReviewClose();
    setQuestions(quiz);
    setQuizSettings(settings);
    setQuestionIndex(0);
    setAnswerFlash(null);
    setTimeRemaining(EIGHTY_DURATION_SECONDS);
    setConfirmingEnd(false);
    setAnnouncement(`Quiz started. ${quiz.length} questions, 8 minutes.`);
    setPhase("playing");
  };

  /** Discards the running quiz: no attempt is created. */
  const endQuiz = () => {
    if (phaseRef.current !== "playing") return;

    phaseRef.current = "intro";
    confirmingEndRef.current = false;
    stopTimer(timerIdRef);
    questionsRef.current = [];
    answersRef.current = [];
    questionIndexRef.current = 0;
    startedAtMsRef.current = 0;
    questionStartedAtMsRef.current = 0;
    deadlineMsRef.current = 0;

    setQuestions([]);
    setQuestionIndex(0);
    setAnswerFlash(null);
    setConfirmingEnd(false);
    setTimeRemaining(EIGHTY_DURATION_SECONDS);
    setPhase("intro");
    setAnnouncement("Quiz ended. Nothing was saved.");
  };

  const showIntro = () => {
    if (phaseRef.current === "playing") return;
    phaseRef.current = "intro";
    setPhase("intro");
  };

  const closeReview = () => {
    onReviewClose();
    showIntro();
  };

  const changeSettings = (next: EightySettings) => {
    setSettings(next);
    saveEightySettings(next);
  };

  const currentQuestion = phase === "playing" ? (questions[questionIndex] ?? null) : null;

  let screen: ReactNode = null;
  if (!active) {
    // Another page is open; the quiz state waits here.
  } else if (currentQuestion) {
    screen = (
      <QuizScreen
        answerFlash={answerFlash}
        confirmingEnd={confirmingEnd}
        durationSeconds={EIGHTY_DURATION_SECONDS}
        onAnswer={submitAnswer}
        onCancelEnd={cancelEnd}
        onConfirmEnd={endQuiz}
        onRequestEnd={requestEnd}
        onSkip={() => submitAnswer(null)}
        question={currentQuestion}
        questionCount={questions.length}
        settings={quizSettings}
        timeRemaining={timeRemaining}
      />
    );
  } else if (reviewAttempt) {
    screen = (
      <AttemptResults
        attempt={reviewAttempt}
        attempts={attempts}
        isLatest={false}
        key={reviewAttempt.id}
        notice={notice}
        onClose={closeReview}
        onOpenDashboard={onOpenDashboard}
        onPlayAgain={startQuiz}
      />
    );
  } else if (phase === "results" && latestAttempt) {
    screen = (
      <AttemptResults
        attempt={latestAttempt}
        attempts={attempts}
        isLatest
        key={latestAttempt.id}
        notice={notice}
        onClose={showIntro}
        onOpenDashboard={onOpenDashboard}
        onPlayAgain={startQuiz}
      />
    );
  } else {
    screen = (
      <IntroScreen
        attempts={attempts}
        loading={loading}
        notice={notice}
        onOpenDashboard={onOpenDashboard}
        onSettingsChange={changeSettings}
        onStart={startQuiz}
        settings={settings}
      />
    );
  }

  return (
    <>
      {screen}
      {/* One live region for every phase, so announcements made while the
          screen changes (like a quiz starting) are still read out. */}
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
