"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { getCategory } from "./categories";
import { formatCountdown } from "./format";
import type { DurationSeconds, Operation } from "./game-domain";
import type { GameScreenProps } from "./screen-types";

const OPERATION_SPEECH: Record<Operation, string> = {
  addition: "plus",
  subtraction: "minus",
  multiplication: "times",
  division: "divided by",
};

const URGENT_SECONDS = 10;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}

function badgeDuration(duration: DurationSeconds): string {
  return duration < 60 ? `${duration} sec` : `${duration / 60} min`;
}

interface TimerBarProps {
  roundId: number;
  duration: number;
  timeRemaining: number;
  urgent: boolean;
}

function TimerBar({ roundId, duration, timeRemaining, urgent }: TimerBarProps) {
  const reducedMotion = usePrefersReducedMotion();

  let fillClass = "gs-timer-fill";
  let fillStyle: CSSProperties;
  if (reducedMotion) {
    // The global reduced-motion rule collapses animations to ~0ms, so step the
    // bar with the clock instead of animating it.
    const ratio = duration > 0 ? Math.max(0, Math.min(1, timeRemaining / duration)) : 0;
    fillStyle = { transform: `scaleX(${ratio})` };
  } else {
    fillClass += " is-draining";
    fillStyle = { animationDuration: `${duration}s` };
  }

  return (
    <div className={urgent ? "gs-timer is-urgent" : "gs-timer"} aria-hidden="true">
      <div key={roundId} className={fillClass} style={fillStyle} />
    </div>
  );
}

export default function GameScreen({
  roundId,
  duration,
  categoryId,
  timeRemaining,
  answeredCount,
  problem,
  answer,
  onAnswerChange,
  answerError,
  answerInputMode,
  inputRef,
  onAnswerKeyDown,
  onEndRound,
  practiceMode,
  feedback,
}: GameScreenProps) {
  const urgent = timeRemaining <= URGENT_SECONDS;
  const category = getCategory(categoryId);
  const cardStyle = { "--cat": category.color } as CSSProperties;

  return (
    <main className="app-shell">
      <section
        className="setup-card game-card gs-card"
        aria-labelledby="game-title"
        style={cardStyle}
      >
        <h1 id="game-title" className="visually-hidden">
          Arithmetic Sprint
        </h1>

        <TimerBar
          roundId={roundId}
          duration={duration}
          timeRemaining={timeRemaining}
          urgent={urgent}
        />

        <div className="gs-toolbar">
          <button
            aria-label="End current round and return to settings"
            className="gs-end-button"
            onClick={onEndRound}
            type="button"
          >
            <span aria-hidden="true" className="gs-end-icon">
              ×
            </span>
            End round
          </button>

          <p className="gs-category">
            <span aria-hidden="true" className="gs-category-dot" />
            <span className="visually-hidden">Category: </span>
            {category.label}
            <span aria-hidden="true" className="gs-category-sep">
              ·
            </span>
            <span className="visually-hidden">, </span>
            {badgeDuration(duration)}
          </p>

          <dl className="gs-stats">
            <div className="gs-stat">
              <dt>Answered</dt>
              <dd
                key={answeredCount}
                className={answeredCount > 0 ? "gs-stat-value is-pulsing" : "gs-stat-value"}
              >
                {answeredCount}
              </dd>
            </div>
            <div className={urgent ? "gs-stat is-urgent" : "gs-stat"}>
              <dt>Time left</dt>
              <dd className="gs-stat-value" aria-label={`${timeRemaining} seconds remaining`}>
                {formatCountdown(timeRemaining)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="gs-stage">
          <p className="gs-problem-number">Problem {answeredCount + 1}</p>
          <div className="gs-equation-wrap">
            <span aria-hidden="true" className="gs-glow" />
            <span key={`flash-${problem.id}`} aria-hidden="true" className="gs-glow-flash" />
            <p className="gs-equation" key={problem.id} aria-hidden="true">
              {problem.prompt} =
            </p>
          </div>
          <p className="visually-hidden" aria-live="polite" aria-atomic="true">
            Problem {answeredCount + 1}: {problem.left} {OPERATION_SPEECH[problem.operation]}{" "}
            {problem.right}.
          </p>

          <form className="gs-answer-form" onSubmit={(event) => event.preventDefault()}>
            <label htmlFor="answer-input">Your answer</label>
            <div className="gs-input-wrap">
              <input
                ref={inputRef}
                id="answer-input"
                aria-describedby={answerError ? "answer-error answer-help" : "answer-help"}
                aria-invalid={answerError ? "true" : undefined}
                autoComplete="off"
                inputMode={answerInputMode}
                onChange={(event) => onAnswerChange(event.target.value)}
                onKeyDown={onAnswerKeyDown}
                spellCheck={false}
                type="text"
                value={answer}
              />
              {practiceMode && feedback ? (
                <span
                  key={feedback.id}
                  aria-hidden="true"
                  className={
                    feedback.correct ? "gs-input-flash is-correct" : "gs-input-flash is-wrong"
                  }
                />
              ) : null}
            </div>

            {practiceMode ? (
              <p className="gs-feedback-slot" role="status">
                {feedback ? (
                  <span
                    key={feedback.id}
                    className={feedback.correct ? "gs-feedback is-correct" : "gs-feedback is-wrong"}
                  >
                    {feedback.correct ? (
                      <>
                        <span aria-hidden="true">✓ </span>Correct
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">× </span>It was {feedback.answer}
                      </>
                    )}
                  </span>
                ) : null}
              </p>
            ) : null}

            <p id="answer-help" className="gs-answer-help">
              Press <kbd>Esc</kbd> to submit and continue.
            </p>
            {answerError ? (
              <p id="answer-error" className="gs-answer-error" role="alert">
                {answerError}
              </p>
            ) : null}
          </form>
        </div>
      </section>
    </main>
  );
}
