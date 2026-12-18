"use client";

import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { getRunCategory, runsInBracket, type RoundCategory } from "./categories";
import type { AnswerLog, AnswerStatus, GameRun } from "./game-domain";
import { getLeaderboardForDuration } from "./game-domain";
import {
  durationAdjective,
  durationLabel,
  formatPercent,
  formatResponseTime,
  formatRunDate,
} from "./format";
import type { ResultsScreenProps } from "./screen-types";

type PersonalBest =
  | { kind: "first" }
  | { kind: "new-best"; previousBest: number; margin: number }
  | { kind: "tied"; previousBest: number }
  | { kind: "below"; previousBest: number; margin: number };

type LogFilter = "all" | "mistakes";

const STATUS_LABELS: Readonly<Record<AnswerStatus, string>> = {
  correct: "Correct",
  incorrect: "Incorrect",
  unanswered: "Unanswered",
};

const STATUS_SYMBOLS: Readonly<Record<AnswerStatus, string>> = {
  correct: "✓",
  incorrect: "×",
  unanswered: "—",
};

/** Minimum correct answers before "slowest answers" are worth calling out. */
const SLOW_HIGHLIGHT_MIN_CORRECT = 5;
const SLOW_HIGHLIGHT_COUNT = 3;

const SCORE_COUNT_UP_MS = 700;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** On the server (and during hydration) show the final score without motion. */
function getServerReducedMotion(): boolean {
  return true;
}

/**
 * Counts from 0 up to `target` with an ease-out curve whenever `runId`
 * changes. Returns `target` immediately when the user prefers reduced motion.
 */
function useCountUp(target: number, runId: string): number {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    getServerReducedMotion,
  );
  const [frame, setFrame] = useState<{ runId: string; value: number } | null>(null);
  const animate = !reducedMotion && target > 0;

  useEffect(() => {
    if (!animate) return;
    let handle = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const progress = Math.min(1, (now - start) / SCORE_COUNT_UP_MS);
      const eased = 1 - (1 - progress) ** 3;
      setFrame({ runId, value: Math.round(target * eased) });
      if (progress < 1) handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [animate, runId, target]);

  if (!animate) return target;
  return frame?.runId === runId ? frame.value : 0;
}

function endedAtMs(run: GameRun): number {
  const parsed = Date.parse(run.endedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getPersonalBest(run: GameRun, runs: readonly GameRun[]): PersonalBest {
  const endedAt = endedAtMs(run);
  let previousBest: number | null = null;
  for (const other of runs) {
    if (other.id === run.id || other.duration !== run.duration) continue;
    if (endedAtMs(other) >= endedAt) continue;
    if (previousBest === null || other.correctCount > previousBest) {
      previousBest = other.correctCount;
    }
  }

  if (previousBest === null) return { kind: "first" };
  if (run.correctCount > previousBest) {
    return { kind: "new-best", previousBest, margin: run.correctCount - previousBest };
  }
  if (run.correctCount === previousBest) return { kind: "tied", previousBest };
  return { kind: "below", previousBest, margin: previousBest - run.correctCount };
}

function getRank(run: GameRun, runs: readonly GameRun[]): { rank: number; total: number } {
  const includesRun = runs.some((other) => other.id === run.id);
  const pool = includesRun ? runs : [run, ...runs];
  const leaderboard = getLeaderboardForDuration(pool, run.duration);
  const index = leaderboard.findIndex((other) => other.id === run.id);
  return { rank: index + 1, total: leaderboard.length };
}

function getSlowestCorrect(logs: readonly AnswerLog[]): AnswerLog[] {
  const correct = logs.filter((log) => log.status === "correct");
  if (correct.length < SLOW_HIGHLIGHT_MIN_CORRECT) return [];
  return correct
    .filter((log) => log.responseTimeMs !== null)
    .sort((a, b) => (b.responseTimeMs ?? 0) - (a.responseTimeMs ?? 0))
    .slice(0, SLOW_HIGHLIGHT_COUNT);
}

function TrophyIcon() {
  return (
    <svg
      aria-hidden="true"
      className="results-best-icon"
      fill="none"
      focusable="false"
      height="18"
      viewBox="0 0 24 24"
      width="18"
    >
      <path
        d="M8 4h8v5a4 4 0 0 1-8 0V4Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
      <path
        d="M8 6H5.5a.5.5 0 0 0-.5.5V8a3 3 0 0 0 3 3M16 6h2.5a.5.5 0 0 1 .5.5V8a3 3 0 0 1-3 3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
      <path
        d="M12 13v4M8.5 20h7M10 17h4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg
      aria-hidden="true"
      className="results-best-icon"
      fill="none"
      focusable="false"
      height="18"
      viewBox="0 0 24 24"
      width="18"
    >
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="3.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function PersonalBestCallout({
  run,
  bracketRuns,
  category,
}: {
  run: GameRun;
  /** Only runs of the same category and round length. */
  bracketRuns: readonly GameRun[];
  category: RoundCategory;
}) {
  const best = getPersonalBest(run, bracketRuns);
  const length = durationAdjective(run.duration);
  const bracket = `${length} ${category.label}`;

  let message: string;
  switch (best.kind) {
    case "first":
      message = `First ${category.label} · ${length} round — this is your benchmark.`;
      break;
    case "new-best":
      message = `New ${bracket} best! +${best.margin} over your previous ${best.previousBest}.`;
      break;
    case "tied":
      message = `Tied your ${bracket} best of ${best.previousBest}.`;
      break;
    case "below":
      message = `${best.margin} short of your ${bracket} best of ${best.previousBest}.`;
      break;
  }

  return (
    <p className={`results-best results-best-${best.kind}`}>
      {best.kind === "new-best" ? (
        <span aria-hidden="true" className="results-best-sparkles">
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </span>
      ) : null}
      {best.kind === "new-best" ? <TrophyIcon /> : <TargetIcon />}
      <span className="results-best-text">{message}</span>
    </p>
  );
}

function CategoryBadge({ category }: { category: RoundCategory }) {
  return (
    <span className="results-category">
      <span aria-hidden="true" className="results-category-dot" />
      {category.label}
    </span>
  );
}

function PracticePanel({
  mistakes,
  slowest,
}: {
  mistakes: readonly AnswerLog[];
  slowest: readonly AnswerLog[];
}) {
  if (mistakes.length === 0 && slowest.length === 0) return null;

  return (
    <section className="results-practice" aria-labelledby="practice-title">
      <div className="results-practice-heading">
        <p className="section-kicker">Next round</p>
        <h2 id="practice-title">Practice these</h2>
      </div>

      {mistakes.length > 0 ? (
        <div className="results-practice-group">
          <h3>
            Missed <span className="results-practice-count">{mistakes.length}</span>
          </h3>
          <ul className="results-chip-list">
            {mistakes.map((log) => (
              <li key={log.id} className="results-chip results-chip-miss">
                <span className="results-chip-problem">
                  {log.problem.prompt} = <strong>{log.problem.answer}</strong>
                </span>
                <span className="results-chip-detail">
                  you said{" "}
                  <s>{log.rawAnswer?.trim() || String(log.userAnswer ?? "—")}</s>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {slowest.length > 0 ? (
        <div className="results-practice-group">
          <h3>
            Slowest correct <span className="results-practice-count">{slowest.length}</span>
          </h3>
          <ul className="results-chip-list">
            {slowest.map((log) => (
              <li key={log.id} className="results-chip results-chip-slow">
                <span className="results-chip-problem">
                  {log.problem.prompt} = <strong>{log.problem.answer}</strong>
                </span>
                <span className="results-chip-detail">
                  {formatResponseTime(log.responseTimeMs)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function YourAnswerCell({ log }: { log: AnswerLog }) {
  if (log.status === "correct") {
    return <td data-label="Your answer">{log.userAnswer ?? log.rawAnswer ?? "—"}</td>;
  }
  if (log.status === "incorrect") {
    const typed = log.rawAnswer?.trim() || String(log.userAnswer ?? "—");
    return (
      <td data-label="Your answer">
        <span className="results-answer-pair">
          <s className="results-answer-wrong">
            <span className="visually-hidden">you answered </span>
            {typed}
          </s>
          <span className="results-answer-right">
            <span className="visually-hidden">, correct answer </span>
            {log.problem.answer}
          </span>
        </span>
      </td>
    );
  }
  return (
    <td data-label="Your answer">
      <span className="results-answer-pair">
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">No answer; correct answer </span>
        <span className="results-answer-muted">({log.problem.answer})</span>
      </span>
    </td>
  );
}

function ProblemLog({
  run,
  mistakeCount,
  slowIds,
}: {
  run: GameRun;
  mistakeCount: number;
  slowIds: ReadonlySet<string>;
}) {
  const [filter, setFilter] = useState<LogFilter>("all");
  const activeFilter: LogFilter = mistakeCount === 0 ? "all" : filter;

  const rows = run.logs
    .map((log, index) => ({ log, number: index + 1 }))
    .filter(({ log }) => activeFilter === "all" || log.status === "incorrect");

  return (
    <section className="problem-log results-log" aria-labelledby="problem-log-title">
      <div className="section-heading">
        <div>
          <p className="section-kicker">Review</p>
          <h2 id="problem-log-title">Problem log</h2>
        </div>
        <span className="selection-count">
          {run.problemsSeen} {run.problemsSeen === 1 ? "problem" : "problems"} seen
        </span>
      </div>

      <div className="results-filter" role="group" aria-label="Filter problems">
        <button
          aria-pressed={activeFilter === "all"}
          className="results-filter-button"
          onClick={() => setFilter("all")}
          type="button"
        >
          All <span className="results-filter-count">({run.logs.length})</span>
        </button>
        <button
          aria-pressed={activeFilter === "mistakes"}
          className="results-filter-button"
          disabled={mistakeCount === 0}
          onClick={() => setFilter("mistakes")}
          type="button"
        >
          Mistakes <span className="results-filter-count">({mistakeCount})</span>
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="results-log-empty">No mistakes this round.</p>
      ) : (
        <div className="table-wrap">
          <table className="problem-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Problem</th>
                <th scope="col">Your answer</th>
                <th scope="col">Result</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ log, number }) => {
                const isSlow = slowIds.has(log.id);
                return (
                  <tr key={log.id} className={`status-${log.status}`}>
                    <td data-label="#" className="results-log-number">
                      {number}
                    </td>
                    <td data-label="Problem" className="problem-expression">
                      {log.problem.prompt}
                    </td>
                    <YourAnswerCell log={log} />
                    <td data-label="Result">
                      <span className="status-label">
                        <span aria-hidden="true">{STATUS_SYMBOLS[log.status]}</span>{" "}
                        {STATUS_LABELS[log.status]}
                      </span>
                    </td>
                    <td
                      data-label="Time"
                      className={isSlow ? "results-time results-time-slow" : "results-time"}
                    >
                      {formatResponseTime(log.responseTimeMs)}
                      {isSlow ? <span className="results-slow-tag">Slow</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function ResultsScreen({
  run,
  runs,
  isLatestRun,
  headingRef,
  onChangeSettings,
  onPlayAgain,
}: ResultsScreenProps) {
  const category = useMemo(() => getRunCategory(run), [run]);
  const bracketRuns = useMemo(
    () => runsInBracket(runs, category.id, run.duration),
    [runs, category.id, run.duration],
  );
  const { rank, total } = useMemo(() => getRank(run, bracketRuns), [run, bracketRuns]);
  const displayedScore = useCountUp(run.correctCount, run.id);
  const mistakes = useMemo(
    () => run.logs.filter((log) => log.status === "incorrect"),
    [run],
  );
  const slowest = useMemo(() => getSlowestCorrect(run.logs), [run]);
  const slowIds = useMemo(() => new Set(slowest.map((log) => log.id)), [slowest]);

  return (
    <section
      className="setup-card results-card"
      aria-labelledby="results-title"
      style={{ "--cat": category.color } as CSSProperties}
    >
      <div aria-hidden="true" className="results-glow" />
      <header className="results-header">
        <div className="results-title-block">
          <p className="eyebrow">{isLatestRun ? "Round complete" : "Saved round"}</p>
          <h1 id="results-title" ref={headingRef} tabIndex={-1}>
            <span aria-hidden="true" className="results-score">
              <span className="results-score-number">{displayedScore}</span> correct
            </span>
            <span className="visually-hidden">{run.correctCount} correct</span>
          </h1>
          <p className="results-meta">
            <CategoryBadge category={category} /> · {durationLabel(run.duration)} ·{" "}
            {formatRunDate(run.endedAt)}
          </p>
          <PersonalBestCallout run={run} bracketRuns={bracketRuns} category={category} />
        </div>
        <div className="results-actions">
          <button className="secondary-button" onClick={onChangeSettings} type="button">
            Change settings
          </button>
          <button className="start-button" onClick={onPlayAgain} type="button">
            Play again <span aria-hidden="true">→</span>
          </button>
        </div>
      </header>

      <dl className="summary-grid results-summary" aria-label="Round summary">
        <div className="summary-stat">
          <dt>
            Rank <span className="visually-hidden">among {category.label} rounds of this length</span>
          </dt>
          <dd>
            #{rank} <span className="results-stat-sub">of {total}</span>
          </dd>
        </div>
        <div className="summary-stat">
          <dt>Attempted</dt>
          <dd>{run.attemptedCount}</dd>
        </div>
        <div className="summary-stat">
          <dt>Accuracy</dt>
          <dd>{formatPercent(run.accuracy)}</dd>
        </div>
        <div className="summary-stat">
          <dt>Avg. answer</dt>
          <dd>{formatResponseTime(run.averageResponseTimeMs)}</dd>
        </div>
      </dl>

      <PracticePanel mistakes={mistakes} slowest={slowest} />

      <ProblemLog key={run.id} run={run} mistakeCount={mistakes.length} slowIds={slowIds} />
    </section>
  );
}
