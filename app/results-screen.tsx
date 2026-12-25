"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { getRunCategory } from "./categories";
import { sprintRoundFromRun } from "./dashboard/stats";
import type { SprintRound } from "./dashboard/types";
import {
  formatPercent,
  formatResponseTime,
  formatShortDate,
  formatShortTime,
  shortDuration,
} from "./format";
import {
  OPERATIONS,
  OPERATION_LABELS,
  compareLeaderboardRuns,
  type AnswerLog,
  type AnswerStatus,
  type GameRun,
} from "./game-domain";
import { assemble } from "./motion";
import Screen from "./screen";
import type { ResultsScreenProps } from "./screen-types";
import { useSprintStore } from "./sprint-store";
import { CrossIcon, DashIcon, TickIcon } from "./ui";

type Column = readonly [label: string, className?: string];

/** A 10-minute round can have hundreds of rows; the rest wait for "Show all". */
const ROW_LIMIT = 60;
const SLOWEST_COUNT = 5;
/** The log tags fewer than the list shows, and only once there are enough to compare. */
const SLOW_TAG_COUNT = 3;
const SLOW_TAG_MIN_ANSWERS = 5;

const STATUS_MARKS: Readonly<Record<AnswerStatus, ReactElement>> = {
  correct: (
    <span className="state good">
      <TickIcon />
      Correct
    </span>
  ),
  incorrect: (
    <span className="state bad">
      <CrossIcon />
      Incorrect
    </span>
  ),
  unanswered: (
    <span className="state slow">
      <DashIcon />
      Unanswered
    </span>
  ),
};

function withMinus(value: string | number): string {
  return String(value).replaceAll("-", "−");
}

function givenAnswer(log: AnswerLog): string {
  return withMinus(log.rawAnswer?.trim() || (log.userAnswer ?? "—"));
}

/** Best score in the bracket before this round was played. */
function getPreviousBest(run: GameRun, bracket: readonly SprintRound[]): number | null {
  const endedAt = Date.parse(run.endedAt);
  const earlier = bracket
    .filter((other) => other.id !== run.id && Date.parse(other.endedAt) < endedAt)
    .map((other) => other.correct);
  return earlier.length > 0 ? Math.max(...earlier) : null;
}

function compareWithBest(score: number, best: number | null, isLatestRun: boolean): string {
  if (best === null) return "First round in this category and length.";
  const target = `your ${isLatestRun ? "previous" : "earlier"} best of ${best}`;
  if (score > best) return `${score - best} more than ${target}.`;
  if (score === best) return `Level with ${target}.`;
  return `${best - score} short of ${target}.`;
}

/** Every round this one is ranked against, itself included, best first like the Scores page. */
function useBracket(run: GameRun, runs: readonly GameRun[]): SprintRound[] {
  const { rounds, roundsStatus } = useSprintStore();
  return useMemo(() => {
    const own = sprintRoundFromRun(run);
    // `runs` is a capped selection: good enough only while the full list isn't there.
    const saved = roundsStatus === "ok" ? rounds : runs.map(sprintRoundFromRun);
    const others = saved.filter(
      ({ id, categoryId, duration }) =>
        id !== own.id && categoryId === own.categoryId && duration === own.duration,
    );
    return [own, ...others].sort(compareLeaderboardRuns);
  }, [rounds, roundsStatus, run, runs]);
}

function getSlowestAnswers(logs: readonly AnswerLog[]): AnswerLog[] {
  return logs
    .filter((log) => log.status !== "unanswered" && log.responseTimeMs !== null)
    .sort((a, b) => (b.responseTimeMs ?? 0) - (a.responseTimeMs ?? 0))
    .slice(0, SLOWEST_COUNT);
}

function getSlowTagged(logs: readonly AnswerLog[]): ReadonlySet<AnswerLog> {
  const slowest = getSlowestAnswers(logs);
  return new Set(slowest.length < SLOW_TAG_MIN_ANSWERS ? [] : slowest.slice(0, SLOW_TAG_COUNT));
}

function getOperationStats(logs: readonly AnswerLog[]) {
  return OPERATIONS.flatMap((operation) => {
    const answered = logs.filter(
      (log) => log.problem.operation === operation && log.status !== "unanswered",
    );
    if (answered.length === 0) return [];
    const times = answered.flatMap((log) => log.responseTimeMs ?? []);
    const correct = answered.filter((log) => log.status === "correct").length;
    return {
      operation,
      answered: answered.length,
      correct,
      accuracy: (correct / answered.length) * 100,
      averageMs:
        times.length > 0 ? times.reduce((sum, time) => sum + time, 0) / times.length : null,
    };
  });
}

interface ResultTableProps {
  /** Id of the heading that names the table. */
  titleId: string;
  columns: readonly Column[];
  rows: readonly ReactElement[];
  /** Keeps the last row in view when a long table is cut short. */
  keepLast?: boolean;
}

function ResultTable({ titleId, columns, rows, keepLast = false }: ResultTableProps) {
  const [showAll, setShowAll] = useState(false);
  const hiddenCount = rows.length - ROW_LIMIT - (keepLast ? 1 : 0);
  const cut = hiddenCount > 0 && !showAll;
  return (
    <>
      <div className="scroll">
        <table aria-labelledby={titleId}>
          <thead>
            <tr>
              {columns.map(([label, className]) => (
                <th className={className} key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cut ? rows.slice(0, ROW_LIMIT) : rows}
            {cut && keepLast ? (
              <>
                <tr>
                  <td className="note" colSpan={columns.length}>
                    {hiddenCount} more not shown
                  </td>
                </tr>
                {rows[rows.length - 1]}
              </>
            ) : null}
          </tbody>
        </table>
      </div>
      {hiddenCount > 0 ? (
        <button
          aria-expanded={showAll}
          className="btn show-all"
          onClick={() => setShowAll(!showAll)}
          type="button"
        >
          {showAll ? `Show first ${ROW_LIMIT}` : `Show all ${rows.length}`}
        </button>
      ) : null}
    </>
  );
}

/** What was typed, with the right answer beside it whenever that differs. */
function LoggedAnswer({ log }: { log: AnswerLog }) {
  if (log.status === "correct") return givenAnswer(log);
  const answer = withMinus(log.problem.answer);
  if (log.status === "incorrect") {
    return (
      <span className="answers">
        <span className="visually-hidden">You put </span>
        <s className="bad">{givenAnswer(log)}</s>
        <span className="visually-hidden">, correct answer </span>
        <strong className="good">{answer}</strong>
      </span>
    );
  }
  return (
    <span className="answers">
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">No answer, correct answer </span>
      <span className="unseen">({answer})</span>
    </span>
  );
}

function MissedSlab({ run, mistakes }: { run: GameRun; mistakes: readonly AnswerLog[] }) {
  return (
    <section aria-labelledby="missed-title" className="slab ledger">
      <h2 id="missed-title">Missed</h2>
      {mistakes.length > 0 ? (
        <ResultTable
          columns={[["Problem"], ["Your answer"], ["Time"]]}
          titleId="missed-title"
          rows={mistakes.map((log) => (
            <tr key={log.id}>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td>
                <LoggedAnswer log={log} />
              </td>
              <td className="took">{formatResponseTime(log.responseTimeMs)}</td>
            </tr>
          ))}
        />
      ) : (
        <p className="empty">
          {run.attemptedCount > 0 ? "No misses this round." : "Nothing answered this round."}
        </p>
      )}
    </section>
  );
}

function SlowestSlab({ logs }: { logs: readonly AnswerLog[] }) {
  const slowest = getSlowestAnswers(logs);
  return (
    <section aria-labelledby="slowest-title" className="slab ledger">
      <h2 id="slowest-title">Slowest answers</h2>
      {slowest.length > 0 ? (
        <ResultTable
          columns={[["Problem"], ["Your answer"], ["Time"]]}
          titleId="slowest-title"
          rows={slowest.map((log) => (
            <tr key={log.id}>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td>
                <LoggedAnswer log={log} />
              </td>
              <td className="took slow">{formatResponseTime(log.responseTimeMs)}</td>
            </tr>
          ))}
        />
      ) : (
        <p className="empty">Nothing answered this round.</p>
      )}
    </section>
  );
}

function OperationsSlab({ logs }: { logs: readonly AnswerLog[] }) {
  const stats = getOperationStats(logs);
  // With one operation this would only repeat the facts strip.
  if (stats.length < 2) return null;
  return (
    <section aria-labelledby="operations-title" className="slab ledger">
      <h2 id="operations-title">By operation</h2>
      <ResultTable
        columns={[["Operation"], ["Correct"], ["Accuracy"], ["Avg time"]]}
        titleId="operations-title"
        rows={stats.map(({ operation, answered, correct, accuracy, averageMs }) => (
          <tr key={operation}>
            <td>{OPERATION_LABELS[operation]}</td>
            <td>
              {correct} of {answered}
            </td>
            <td>{formatPercent(accuracy)}</td>
            <td className="took">{formatResponseTime(averageMs)}</td>
          </tr>
        ))}
      />
    </section>
  );
}

function ProblemLog({ logs, mistakeCount }: { logs: readonly AnswerLog[]; mistakeCount: number }) {
  const slow = getSlowTagged(logs);

  return (
    <section aria-labelledby="log-title" className="slab ledger problem-log">
      <div className="head">
        <div>
          <h2 id="log-title">Problem log</h2>
          <p>
            {logs.length} {logs.length === 1 ? "problem" : "problems"}, {mistakeCount || "none"} wrong
          </p>
        </div>
      </div>
      {logs.length > 0 ? (
        <ResultTable
          columns={[["#"], ["Problem"], ["Your answer"], ["Result"], ["Time"]]}
          // The problem on screen when time ran out.
          keepLast={logs[logs.length - 1].status === "unanswered"}
          titleId="log-title"
          rows={logs.map((log, index) => (
            <tr className={log.status === "unanswered" ? "unanswered" : undefined} key={log.id}>
              <td>{index + 1}</td>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td>
                <LoggedAnswer log={log} />
              </td>
              <td>{STATUS_MARKS[log.status]}</td>
              <td className={slow.has(log) ? "took slow" : "took"}>
                {formatResponseTime(log.responseTimeMs)}
                {slow.has(log) ? <span className="slow-tag">Slow</span> : null}
              </td>
            </tr>
          ))}
        />
      ) : (
        <p className="empty">No problems in this round.</p>
      )}
    </section>
  );
}

export default function ResultsScreen({
  run,
  runs,
  isLatestRun,
  historyNotice,
  onChangeSettings,
  onPlayAgain,
}: ResultsScreenProps) {
  const scoreRef = useRef<HTMLDivElement>(null);
  const category = getRunCategory(run);
  const bracket = useBracket(run, runs);
  const rank = bracket.findIndex(({ id }) => id === run.id) + 1;
  const previousBest = getPreviousBest(run, bracket);
  const mistakes = run.logs.filter((log) => log.status === "incorrect");
  const bracketName = `${category.label}, ${shortDuration(run.duration)}`;

  useLayoutEffect(() => {
    if (scoreRef.current) assemble(scoreRef.current);
  }, []);

  return (
    <Screen labelledBy="results-title" name="results" title="Round results">
      <div className="result-top">
        <div>
          <h1 className="title" id="results-title" tabIndex={-1}>
            {bracketName}
          </h1>
          <div className="score">
            <div className={run.correctCount > 99 ? "score-num long" : "score-num"} ref={scoreRef}>
              {run.correctCount}
            </div>
          </div>
          <p className="score-cap">{run.correctCount === 1 ? "correct answer" : "correct answers"}</p>
          <p className="score-sub">{compareWithBest(run.correctCount, previousBest, isLatestRun)}</p>
          {/* Always present, so a failed save is read out when it happens. */}
          <p className="result-notice" role="status">
            {historyNotice}
          </p>
          <div className="acts">
            <button className="btn hot" onClick={onPlayAgain} type="button">
              Play again
            </button>
            <button className="btn" onClick={onChangeSettings} type="button">
              Change settings
            </button>
          </div>
        </div>
      </div>

      <div className="slab strip">
        <dl className="facts">
          <div>
            <dt>
              Rank<span className="visually-hidden"> in {bracketName}</span>
            </dt>
            <dd>
              {rank} of {bracket.length}
            </dd>
          </div>
          <div>
            <dt>Attempted</dt>
            <dd>{run.attemptedCount}</dd>
          </div>
          <div>
            <dt>Accuracy</dt>
            <dd>{run.attemptedCount > 0 ? formatPercent(run.accuracy) : "—"}</dd>
          </div>
          <div>
            <dt>Average time</dt>
            <dd>{formatResponseTime(run.averageResponseTimeMs)}</dd>
          </div>
          <div>
            <dt>Played</dt>
            <dd>
              {formatShortDate(run.endedAt)} <small>{formatShortTime(run.endedAt)}</small>
            </dd>
          </div>
        </dl>
      </div>

      <div className="two">
        <div className="stack">
          <MissedSlab mistakes={mistakes} run={run} />
          <SlowestSlab logs={run.logs} />
          <OperationsSlab logs={run.logs} />
        </div>
        <ProblemLog logs={run.logs} mistakeCount={mistakes.length} />
      </div>
    </Screen>
  );
}
