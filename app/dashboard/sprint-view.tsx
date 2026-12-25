"use client";

import { useId, useMemo, useState } from "react";
import BarChart from "../charts/bar-chart";
import { OPERATION_LABELS, type Operation } from "../game-domain";
import { formatPercent, formatResponseTime, formatRunDate, formatShortDate } from "../format";
import {
  COLLAPSED_ROWS,
  Kpis,
  OpenButton,
  OperationList,
  ScoreTable,
  ShowAll,
  countOf,
  formatAccuracy,
  formatPracticeTime,
} from "./sprint-parts";
import { operationTotals, overviewOf, scoreEntries, sprintBrackets } from "./stats";
import type { OperationTotals, ScoreEntry, SprintBracket, SprintViewProps } from "./types";

/** Verbs fit under the narrow bars. */
const SHORT_LABELS: Readonly<Record<Operation, string>> = {
  addition: "Add",
  subtraction: "Subtract",
  multiplication: "Multiply",
  division: "Divide",
};

/** More bars than this are too thin to read or tap on a phone. */
const CHART_ROUNDS = 60;

const toSeconds = (milliseconds: number) => milliseconds / 1000;

function ScoreOverTime({ brackets }: { brackets: readonly SprintBracket[] }) {
  const selectId = useId();
  const [picked, setPicked] = useState<string | null>(null);
  // The picked one can be missing from a shorter range.
  const bracket = brackets.find(({ key }) => key === picked) ?? brackets[0];
  const { rounds, best, latest } = bracket;
  const average = Math.round(bracket.averageScore);
  // Only the bars are limited: best and average still count every round in range.
  const drawn = rounds.slice(-CHART_ROUNDS);
  const capped = drawn.length < rounds.length;
  const drawnText = `${capped ? "the latest " : ""}${countOf(drawn.length, "round")}`;
  const timed = drawn.filter((round) => round.averageResponseTimeMs !== null);

  return (
    <section className="slab c8">
      <div className="head">
        <div>
          <h2>Score over time</h2>
          <p>
            {capped
              ? `Correct answers in your latest ${CHART_ROUNDS} rounds. The dashed line is your average over all ${rounds.length.toLocaleString()} rounds: ${average}.`
              : `Correct answers in each round. The dashed line is your average, ${average}.`}
          </p>
        </div>
        <div className="picker">
          <label className="note" htmlFor={selectId}>
            Category and length
          </label>
          <span className="pick">
            <select
              id={selectId}
              onChange={(event) => setPicked(event.target.value)}
              value={bracket.key}
            >
              {brackets.map(({ key, label, rounds: played }) => (
                <option key={key} value={key}>
                  {label} ({countOf(played.length, "round")})
                </option>
              ))}
            </select>
          </span>
        </div>
      </div>
      <BarChart
        average={bracket.averageScore}
        height={270}
        rows={drawn.map((round) => ({
          key: round.id,
          label: formatShortDate(round.endedAt),
          segments: [[round.score, "right"]],
          tip: `${formatRunDate(round.endedAt)}\n${round.score} correct, ${round.incorrect} wrong\n${formatAccuracy(round)} accuracy`,
        }))}
        showValues
        summary={`Scores in ${drawnText} of ${bracket.label}. Best ${best.score}, average ${average}, latest ${latest.score}${capped ? `, over all ${countOf(rounds.length, "round")}` : ""}.`}
        xTitle="Round date"
        yTitle="Correct answers"
      />
      <h3>Time per answer</h3>
      <BarChart
        height={280}
        rows={timed.map((round) => ({
          key: round.id,
          label: formatShortDate(round.endedAt),
          segments: [[toSeconds(round.averageResponseTimeMs!), "right"]],
          over: toSeconds(round.averageResponseTimeMs!).toFixed(1),
          tip: `${formatRunDate(round.endedAt)}\n${formatResponseTime(round.averageResponseTimeMs)} average`,
        }))}
        showValues
        summary={`Average seconds per answer in ${drawnText} of ${bracket.label}.`}
        unit="s"
        xTitle="Round date"
        yTitle="Average time"
      />
    </section>
  );
}

function OperationTimes({ totals }: { totals: readonly OperationTotals[] }) {
  const timed = totals.filter((total) => total.averageResponseTimeMs !== null);
  if (timed.length === 0) return null;
  return (
    <>
      <h3>Time by operation</h3>
      <BarChart
        height={230}
        rows={timed.map(({ operation, answered, averageResponseTimeMs }) => ({
          key: operation,
          label: SHORT_LABELS[operation],
          segments: [[toSeconds(averageResponseTimeMs!), "right"]],
          over: toSeconds(averageResponseTimeMs!).toFixed(1),
          tip: `${OPERATION_LABELS[operation]}\n${formatResponseTime(averageResponseTimeMs)} average\n${countOf(answered, "answer")}`,
        }))}
        showValues
        summary="Average seconds per answer for each operation."
        unit="s"
        xTitle="Operation"
        yTitle="Average time"
      />
    </>
  );
}

const SORTS = {
  endedAt: "Date",
  score: "Score",
  accuracy: "Accuracy",
} as const;

type SortField = keyof typeof SORTS;

function compareBy(field: SortField, a: ScoreEntry, b: ScoreEntry): number {
  return field === "endedAt" ? Date.parse(a.endedAt) - Date.parse(b.endedAt) : a[field] - b[field];
}

interface HistoryProps {
  /** Newest first. */
  entries: readonly ScoreEntry[];
  onOpenRound: (id: string) => void;
}

function RoundHistory({ entries, onOpenRound }: HistoryProps) {
  const [sort, setSort] = useState<{ field: SortField; descending: boolean }>({
    field: "endedAt",
    descending: true,
  });
  const [expanded, setExpanded] = useState(false);

  // Sorting is stable, so ties stay newest first.
  const sorted = [...entries].sort(
    (a, b) => compareBy(sort.field, a, b) * (sort.descending ? -1 : 1),
  );

  const sortHeader = (field: SortField) => {
    const active = sort.field === field;
    const direction = sort.descending ? "descending" : "ascending";
    return (
      <th aria-sort={active ? direction : undefined} className="n" scope="col">
        <button
          className="sort"
          onClick={() => setSort({ field, descending: active ? !sort.descending : true })}
          type="button"
        >
          {SORTS[field]}
        </button>
      </th>
    );
  };

  return (
    <section className="slab c6">
      <div className="head">
        <div>
          <h2>Round history</h2>
          <p>Every round in this range.</p>
        </div>
      </div>
      <ScoreTable
        caption="Round history"
        head={
          <>
            <th scope="col">Round</th>
            {sortHeader("score")}
            {sortHeader("accuracy")}
            {sortHeader("endedAt")}
          </>
        }
      >
        {(expanded ? sorted : sorted.slice(0, COLLAPSED_ROWS)).map((entry) => (
          <tr key={entry.id}>
            <td>{entry.label}</td>
            <td className="n strong">{entry.score}</td>
            <td className="n">{formatAccuracy(entry)}</td>
            <td className="n date">{formatShortDate(entry.endedAt)}</td>
            <td className="n">
              <OpenButton
                onClick={() => onOpenRound(entry.id)}
                what={`${entry.label}, ${formatShortDate(entry.endedAt)}`}
              />
            </td>
          </tr>
        ))}
      </ScoreTable>
      <ShowAll count={entries.length} expanded={expanded} onChange={setExpanded} />
    </section>
  );
}

export default function SprintView({ rounds, dayStreak, onOpenRound }: SprintViewProps) {
  const [allBests, setAllBests] = useState(false);
  const { entries, overview, operations, brackets } = useMemo(() => {
    const entries = scoreEntries(rounds, []);
    return {
      entries,
      overview: overviewOf(entries),
      operations: operationTotals(rounds, []),
      brackets: sprintBrackets(rounds),
    };
  }, [rounds]);

  return (
    <>
      <Kpis
        items={[
          ["Answered", overview.answered.toLocaleString()],
          ["Accuracy", overview.accuracy === null ? "—" : formatPercent(overview.accuracy)],
          ["Avg time", formatResponseTime(overview.averageResponseTimeMs)],
          ["Rounds", overview.rounds.toLocaleString()],
          ["Practice time", formatPracticeTime(overview.practiceMs)],
          ["Day streak", dayStreak],
        ]}
        lead={["Correct answers", overview.correct.toLocaleString()]}
      />
      <div className="dash">
        {brackets.length > 0 ? <ScoreOverTime brackets={brackets} /> : null}

        <section className="slab c4">
          <h2>Operations</h2>
          <p>Accuracy over every sprint in this range.</p>
          <OperationList totals={operations} />
          <OperationTimes totals={operations} />
        </section>

        <section className="slab c6 bests">
          <div className="head">
            <div>
              <h2>Personal bests</h2>
              <p>Scores in this range for each category and round length, most played first.</p>
            </div>
          </div>
          <ScoreTable
            caption="Personal bests"
            head={
              <>
                <th scope="col">Round</th>
                <th className="n optional" scope="col">Played</th>
                <th className="n" scope="col">Best</th>
                <th className="n" scope="col">Average</th>
                <th className="n" scope="col">Latest</th>
              </>
            }
          >
            {(allBests ? brackets : brackets.slice(0, COLLAPSED_ROWS)).map((bracket) => (
              <tr key={bracket.key}>
                <td>{bracket.label}</td>
                <td className="n optional">{bracket.rounds.length}</td>
                <td className="n strong">{bracket.best.score}</td>
                <td className="n">{Math.round(bracket.averageScore)}</td>
                <td className="n">{bracket.latest.score}</td>
                <td className="n">
                  <OpenButton
                    onClick={() => onOpenRound(bracket.best.id)}
                    what={`the best ${bracket.label} round`}
                  />
                </td>
              </tr>
            ))}
          </ScoreTable>
          <ShowAll count={brackets.length} expanded={allBests} onChange={setAllBests} />
        </section>

        <RoundHistory entries={entries} onOpenRound={onOpenRound} />
      </div>
    </>
  );
}
