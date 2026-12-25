"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { formatCountdown } from "./format";
import type { Operation, Problem } from "./game-domain";
import { flyPast, fromDepth, shatter } from "./motion";
import { scene } from "./scene/scene";
import Screen from "./screen";
import type { GameScreenProps } from "./screen-types";
import { CrossIcon, TickIcon } from "./ui";

const URGENT_SECONDS = 10;

const OPERATION_SPEECH: Record<Operation, string> = {
  addition: "plus",
  subtraction: "minus",
  multiplication: "times",
  division: "divided by",
};

/** The problem as shown, with real minus signs on negative numbers. */
function problemText(problem: Problem): string {
  return problem.prompt.replaceAll("-", "−");
}

/** Width of the text in characters; `.prob` sizes itself to fit it. */
function widthInChars(text: string): number {
  return Math.max(5, text.replaceAll(" ", "").length + 0.9);
}

export default function GameScreen({
  duration,
  timeRemaining,
  answeredCount,
  problem,
  answer,
  onAnswerChange,
  answerError,
  answerInputMode,
  inputRef,
  onAnswerKeyDown,
  onSubmit,
  onEndRound,
  feedback,
}: GameScreenProps) {
  const problemRef = useRef<HTMLDivElement>(null);
  const shownTextRef = useRef("");
  const urgent = timeRemaining <= URGENT_SECONDS;
  const text = problemText(problem);
  const outcome = feedback && (feedback.correct ? "Right" : "Wrong");

  // `feedback` is a dependency because a missed-problems round can deal the
  // same problem twice in a row.
  useLayoutEffect(() => {
    const element = problemRef.current;
    if (!element) return;
    const outgoing = shownTextRef.current;
    shownTextRef.current = text;

    if (feedback) {
      // The page already shows the next problem, so the copy gets the old one back.
      const prepare = (copy: HTMLElement) => {
        copy.textContent = outgoing;
        copy.style.setProperty("--n", String(widthInChars(outgoing)));
      };
      if (feedback.correct) flyPast(element, { prepare });
      else shatter(element, { prepare });
      scene.step(feedback.correct);
    }
    fromDepth(element);
  }, [feedback, text]);

  return (
    <Screen labelledBy="round-title" live name="play" title="Round" urgent={urgent}>
      <h1 className="visually-hidden" id="round-title" tabIndex={-1}>
        Round
      </h1>
      <div aria-hidden="true" className="time">
        {/* The animation overrides the transform; without motion, the transform steps. */}
        <i
          className="drain"
          style={{
            animationDuration: `${duration}s`,
            transform: `scaleX(${timeRemaining / duration})`,
          }}
        />
      </div>

      <div className="hud">
        <div aria-label={`${timeRemaining} seconds remaining`} className="clock" role="timer">
          <span>{formatCountdown(timeRemaining)}</span>
          <small>Last 10 seconds</small>
        </div>
        <div className="count">
          <b>{answeredCount}</b> answered
        </div>
        <button className="btn end" onClick={onEndRound} type="button">
          End round
        </button>
      </div>

      <div className="arena">
        <div
          aria-hidden="true"
          className={`verdict${feedback ? (feedback.correct ? " yes" : " no") : ""}`}
        >
          {feedback ? feedback.correct ? <TickIcon /> : <CrossIcon /> : null}
          {outcome}
        </div>
        <div aria-hidden="true" className="flight">
          <div
            className="prob"
            ref={problemRef}
            style={{ "--n": widthInChars(text) } as CSSProperties}
          >
            {text}
          </div>
        </div>
        <p aria-atomic="true" aria-live="polite" className="visually-hidden">
          {outcome ? `${outcome}. ` : ""}
          Problem {answeredCount + 1}: {problem.left} {OPERATION_SPEECH[problem.operation]}{" "}
          {problem.right}.
        </p>

        <form autoComplete="off" className="answer" onSubmit={(event) => event.preventDefault()}>
          <label htmlFor="answer">Your answer</label>
          <input
            aria-describedby="answer-hint answer-help"
            aria-invalid={answerError ? "true" : undefined}
            autoComplete="off"
            autoCorrect="off"
            id="answer"
            inputMode={answerInputMode}
            // Room for the longest whole number the game accepts, with its sign.
            maxLength={17}
            onChange={(event) => onAnswerChange(event.target.value)}
            onKeyDown={onAnswerKeyDown}
            ref={inputRef}
            spellCheck={false}
            type="text"
            value={answer}
          />
          <button
            className="btn"
            onClick={() => {
              onSubmit();
              inputRef.current?.focus({ preventScroll: true });
            }}
            // Pressing the button must not take focus, or phones close the keyboard.
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          >
            Submit <kbd>Esc</kbd>
          </button>
          <span className="visually-hidden" id="answer-help">
            Press Esc to submit and continue.
          </span>
          <p className={`hint${answerError ? " bad" : ""}`} id="answer-hint" role="alert">
            {answerError}
          </p>
        </form>
      </div>
    </Screen>
  );
}
