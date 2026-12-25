"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { formatCountdown } from "../format";
import { flyPast, fromDepth, shatter } from "../motion";
import { scene } from "../scene/scene";
import Screen from "../screen";
import { CrossIcon, TickIcon } from "../ui";
import MathText from "./math-text";
import type { EightyQuestion, EightySettings } from "./types";

/** Outcome of the answer just given, with what is needed to animate it away. */
export interface AnswerFlash {
  /** Unique per answer, so the effect plays every time. */
  id: number;
  correct: boolean;
  /** The question that was answered, no longer on screen. */
  question: EightyQuestion;
  selectedIndex: number;
}

export interface QuizScreenProps {
  question: EightyQuestion;
  questionCount: number;
  durationSeconds: number;
  /** Whole seconds left on the clock. */
  timeRemaining: number;
  settings: EightySettings;
  /** True while the "End this quiz?" dialog is open. */
  confirmingEnd: boolean;
  /** The previous answer's outcome; null at the start and after a skip. */
  answerFlash: AnswerFlash | null;
  onAnswer: (optionIndex: number) => void;
  onSkip: () => void;
  onRequestEnd: () => void;
  onCancelEnd: () => void;
  onConfirmEnd: () => void;
}

const URGENT_SECONDS = 10;

const SPOKEN_SYMBOLS: Readonly<Record<string, string>> = {
  "+": "plus",
  "−": "minus",
  "-": "minus",
  "×": "times",
  "÷": "divided by",
  "=": "equals",
  "?": "what number",
};

/** "3/4" → "3 over 4", "−2.5" → "negative 2.5". */
function spokenNumber(token: string): string {
  const bare = token.replace(/[()]/g, "");
  const negative = /^[−-]/.test(bare);
  const magnitude = (negative ? bare.slice(1) : bare).replace("/", " over ");
  return negative ? `negative ${magnitude}` : magnitude;
}

/** "66 × ? = 138.6" → "66 times what number equals 138.6". */
function spokenMaths(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => SPOKEN_SYMBOLS[token] ?? spokenNumber(token))
    .join(" ");
}

function spokenClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  const minutePart = `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const secondPart = `${rest} ${rest === 1 ? "second" : "seconds"}`;
  return minutes > 0 ? `${minutePart} ${secondPart} remaining` : `${secondPart} remaining`;
}

/** The whole equation with its right answer: "48 × 25 = 1200", "66 × 2.1 = 138.6". */
function solved({ prompt, shape, options, correctIndex }: EightyQuestion): string {
  const answer = options[correctIndex];
  return shape === "direct" ? `${prompt} = ${answer}` : prompt.replace("?", answer);
}

/** Roughly how many digits wide a prompt is; live.css sizes the problem by it. */
function promptWidth(prompt: string): number {
  const parts = prompt
    .replace(/(\d+)\/(\d+)/g, (_, top: string, bottom: string) =>
      top.length > bottom.length ? top : bottom,
    )
    .split(" ");
  // The two spaces around each sign are about as wide as one more digit.
  const spaces = ((parts.length - 1) / 2) * 0.9;
  return Math.max(5, parts.join("").length + spaces);
}

/** For the eyes only; the live region reads out `spokenVerdict`. */
function Verdict({ flash, skipped }: { flash: AnswerFlash | null; skipped: boolean }) {
  if (!flash) {
    return (
      <div aria-hidden="true" className="verdict">
        {skipped ? "Skipped" : null}
      </div>
    );
  }
  if (flash.correct) {
    return (
      <div aria-hidden="true" className="verdict yes">
        <TickIcon />
        Right
      </div>
    );
  }
  return (
    <div aria-hidden="true" className="verdict no">
      <CrossIcon />
      Wrong
      <span>
        <MathText text={solved(flash.question)} />
      </span>
    </div>
  );
}

function spokenVerdict(flash: AnswerFlash | null, skipped: boolean): string {
  if (!flash) return skipped ? "Skipped. " : "";
  return flash.correct ? "Right. " : `Wrong. ${spokenMaths(solved(flash.question))}. `;
}

export default function QuizScreen({
  question,
  questionCount,
  durationSeconds,
  timeRemaining,
  settings,
  confirmingEnd,
  answerFlash,
  onAnswer,
  onSkip,
  onRequestEnd,
  onCancelEnd,
  onConfirmEnd,
}: QuizScreenProps) {
  const countRef = useRef<HTMLHeadingElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  /** Markup of the options on screen, to put back into the copy that flies off. */
  const shownOptionsRef = useRef<readonly string[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepGoingRef = useRef<HTMLButtonElement>(null);

  /** The question the pointer last moved over. */
  const [pointedQuestionId, setPointedQuestionId] = useState<string | null>(null);

  const questionNumber = question.index + 1;
  const skipped = !answerFlash && question.index > 0;

  // The next question is already on screen when the last answer's effect starts.
  useLayoutEffect(() => {
    const buttons = [
      ...(optionsRef.current?.querySelectorAll<HTMLElement>(".opt:not(.ghost)") ?? []),
    ];
    const previous = shownOptionsRef.current;
    shownOptionsRef.current = buttons.map(
      (button) => button.querySelector(".val")?.innerHTML ?? "",
    );

    if (answerFlash) {
      const { correct, selectedIndex } = answerFlash;
      const sendOff = correct ? flyPast : shatter;
      sendOff(buttons[selectedIndex], {
        prepare: (copy) => {
          const value = copy.querySelector(".val");
          if (value) value.innerHTML = previous[selectedIndex] ?? "";
        },
      });
      scene.step(correct);
    }
    if (problemRef.current) fromDepth(problemRef.current);
  }, [answerFlash, question]);

  // Focus never stays on an option or Skip, so Enter or Space can't answer the
  // next question by accident.
  useEffect(() => {
    if (!confirmingEnd) countRef.current?.focus({ preventScroll: true });
  }, [confirmingEnd, question]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!confirmingEnd || !dialog) return;
    dialog.showModal();
    keepGoingRef.current?.focus();
    return () => dialog.close();
  }, [confirmingEnd]);

  const spokenOptions = question.options
    .map((option, index) => `${index + 1}: ${spokenNumber(option)}`)
    .join("; ");

  return (
    <Screen live name="quiz" title="80 in 8" urgent={timeRemaining <= URGENT_SECONDS}>
      <h1 className="visually-hidden">80 in 8</h1>
      <div aria-hidden="true" className="time">
        {/* The animation drains the bar; with reduced motion the transform steps it. */}
        <i
          className="drain"
          style={{
            animationDuration: `${durationSeconds}s`,
            transform: `scaleX(${timeRemaining / durationSeconds})`,
          }}
        />
      </div>
      <div className="hud">
        <div aria-label={spokenClock(timeRemaining)} className="clock" role="timer">
          <span>{formatCountdown(timeRemaining)}</span>
          <small>Last 10 seconds</small>
        </div>
        <h2 className="count" ref={countRef} tabIndex={-1}>
          Question <b>{questionNumber}</b> of {questionCount}
        </h2>
        <button aria-label="End quiz" className="btn end" onClick={onRequestEnd} type="button">
          End
        </button>
      </div>

      <div className="arena">
        <Verdict flash={answerFlash} skipped={skipped} />
        <div aria-hidden="true" className="flight">
          <div
            className="prob"
            ref={problemRef}
            style={{ "--n": promptWidth(question.prompt) } as CSSProperties}
          >
            <MathText text={question.prompt} />
          </div>
        </div>
        <p aria-atomic="true" aria-live="polite" className="visually-hidden">
          {spokenVerdict(answerFlash, skipped)}
          Question {questionNumber}: {spokenMaths(question.prompt)}. Options: {spokenOptions}.
        </p>
      </div>

      <div>
        {/* A pointer resting where it last clicked must not light up an option. */}
        <div
          aria-label="Answer options"
          className={pointedQuestionId === question.id ? "options pointing" : "options"}
          onPointerMove={() => setPointedQuestionId(question.id)}
          ref={optionsRef}
          role="group"
        >
          {question.options.map((option, index) => (
            <div className="optwrap" key={index}>
              {/* A new button per question, so no pressed state carries over. The
                  wrap stays, as the last answer may still be flying off in it. */}
              <button
                aria-label={`Option ${index + 1}: ${spokenNumber(option)}`}
                className="opt"
                key={question.id}
                onClick={() => onAnswer(index)}
                type="button"
              >
                <kbd>{index + 1}</kbd>
                <span className="val">
                  <MathText text={option} />
                </span>
              </button>
            </div>
          ))}
        </div>
        <div className="below">
          <span>
            Press <kbd>1</kbd> to <kbd>4</kbd> to answer
          </span>
          {settings.allowSkip ? (
            <button className="btn" onClick={onSkip} type="button">
              Skip <kbd>S</kbd>
            </button>
          ) : null}
        </div>
      </div>

      <dialog aria-labelledby="confirm-end-title" onClose={onCancelEnd} ref={dialogRef}>
        <h2 id="confirm-end-title">End this quiz?</h2>
        <p>The clock is still running. If you end now, this attempt is not saved.</p>
        <div className="acts">
          <button className="btn hot" onClick={onConfirmEnd} type="button">
            End quiz
          </button>
          <button className="btn" onClick={onCancelEnd} ref={keepGoingRef} type="button">
            Keep going
          </button>
        </div>
      </dialog>
    </Screen>
  );
}
