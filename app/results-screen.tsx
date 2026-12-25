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
import { CrossIcon, DashIcon, Seg, TickIcon } from "./ui";

type LogFilter = "all" | "mistakes";
type Column = readonly [label: string, className?: string];

/** A 10-minute round can have hundreds of rows; the rest wait for "Show all". */
const ROW_LIMIT = 60;
const SLOWEST_COUNT = 5;

const LOG_FILTERS = [
  ["all", "All"],
  ["mistakes", "Mistakes"],
] as const;

const STATUS_MARKS: Readonly<Record<AnswerStatus, ReactElement>> = {
  correct: (
    <span className="state good">
      <TickIcon />
      Right
    </span>
  ),
  incorrect: (
    <span className="state bad">
      <CrossIcon />
      Wrong
    </span>
  ),
  unanswered: (
    <span className="state">
      <DashIcon />
      Not answered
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

function getSlowestCorrect(logs: readonly AnswerLog[]): AnswerLog[] {
  return logs
    .filter((log) => log.status === "correct" && log.responseTimeMs !== null)
    .sort((a, b) => (b.responseTimeMs ?? 0) - (a.responseTimeMs ?? 0))
    .slice(0, SLOWEST_COUNT);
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

function MissedSlab({ run, mistakes }: { run: GameRun; mistakes: readonly AnswerLog[] }) {
  return (
    <section aria-labelledby="missed-title" className="slab">
      <h2 id="missed-title">Missed</h2>
      {mistakes.length > 0 ? (
        <ResultTable
          columns={[["Problem"], ["You put", "n"], ["Answer", "n"], ["Time", "n"]]}
          titleId="missed-title"
          rows={mistakes.map((log) => (
            <tr key={log.id}>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td className="n bad">{givenAnswer(log)}</td>
              <td className="n">{withMinus(log.problem.answer)}</td>
              <td className="n">{formatResponseTime(log.responseTimeMs)}</td>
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
  const slowest = getSlowestCorrect(logs);
  return (
    <section aria-labelledby="slowest-title" className="slab">
      <h2 id="slowest-title">Slowest correct answers</h2>
      {slowest.length > 0 ? (
        <ResultTable
          columns={[["Problem"], ["You put", "n"], ["Answer", "n"], ["Time", "n"]]}
          titleId="slowest-title"
          rows={slowest.map((log) => (
            <tr key={log.id}>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td className="n">{givenAnswer(log)}</td>
              <td className="n">{withMinus(log.problem.answer)}</td>
              <td className="n slow">{formatResponseTime(log.responseTimeMs)}</td>
            </tr>
          ))}
        />
      ) : (
        <p className="empty">No correct answers to time.</p>
      )}
    </section>
  );
}

function OperationsSlab({ logs }: { logs: readonly AnswerLog[] }) {
  const stats = getOperationStats(logs);
  // With one operation this would only repeat the facts strip.
  if (stats.length < 2) return null;
  return (
    <section aria-labelledby="operations-title" className="slab">
      <h2 id="operations-title">By operation</h2>
      <ResultTable
        columns={[["Operation"], ["Correct", "n"], ["Accuracy", "n"], ["Avg time", "n"]]}
        titleId="operations-title"
        rows={stats.map(({ operation, answered, correct, accuracy, averageMs }) => (
          <tr key={operation}>
            <td>{OPERATION_LABELS[operation]}</td>
            <td className="n">
              {correct} of {answered}
            </td>
            <td className="n">{formatPercent(accuracy)}</td>
            <td className="n">{formatResponseTime(averageMs)}</td>
          </tr>
        ))}
      />
    </section>
  );
}

function ProblemLog({ logs, mistakeCount }: { logs: readonly AnswerLog[]; mistakeCount: number }) {
  const [filter, setFilter] = useState<LogFilter>("all");
  /** The round's slowest correct answers, as listed above the log. */
  const slowest = new Set(getSlowestCorrect(logs));
  const rows = logs
    .map((log, index) => ({ log, number: index + 1 }))
    .filter(({ log }) => filter === "all" || log.status === "incorrect");

  return (
    <section aria-labelledby="log-title" className="slab">
      <div className="head">
        <div>
          <h2 id="log-title">Problem log</h2>
          <p>
            {logs.length} {logs.length === 1 ? "problem" : "problems"}, {mistakeCount || "none"} wrong
          </p>
        </div>
        <Seg legend="Show" onChange={setFilter} options={LOG_FILTERS} value={filter} />
      </div>
      {rows.length > 0 ? (
        <ResultTable
          columns={[["#"], ["Problem"], ["You put", "n"], ["Answer", "n"], ["Time", "n"], ["Result"]]}
          // The problem on screen when time ran out.
          keepLast={rows[rows.length - 1].log.status === "unanswered"}
          key={filter}
          titleId="log-title"
          rows={rows.map(({ log, number }) => (
            <tr key={log.id}>
              <td>{number}</td>
              <td className="strong sum">{withMinus(log.problem.prompt)}</td>
              <td className="n">{givenAnswer(log)}</td>
              <td className="n">{withMinus(log.problem.answer)}</td>
              <td className={slowest.has(log) ? "n slow" : "n"}>
                {formatResponseTime(log.responseTimeMs)}
              </td>
              <td>{STATUS_MARKS[log.status]}</td>
            </tr>
          ))}
        />
      ) : (
        <p className="empty">No mistakes in this round.</p>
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
