"use client";

import { useMemo, useState } from "react";
import BarChart, { BarLegend, type BarKind, type BarRow } from "../charts/bar-chart";
import { overviewStats } from "../eighty/stats";
import { formatPercent, formatResponseTime, formatShortDate } from "../format";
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
  formatScore,
} from "./sprint-parts";
import { activityByDay, operationTotals, overviewOf, scoreEntries, sprintBrackets } from "./stats";
import type { ActivityDay, AllViewProps } from "./types";

const ACTIVITY_DAYS = 30;

/** One row of the personal bests table. */
interface Best {
  key: string;
  label: string;
  rounds: number;
  score: number;
  endedAt: string;
  open: () => void;
}

function activityRow({ date, sprint, eighty }: ActivityDay, both: boolean): BarRow {
  // Without a zone the date reads as local midnight, which is the day it names.
  const label = formatShortDate(`${date}T00:00`);
  const split = both ? `\nSprint ${sprint}\n80 in 8 ${eighty}` : "";
  return {
    key: date,
    label,
    segments: [
      [sprint, "right"],
      [eighty, "wrong"],
    ],
    tip: `${label}\n${countOf(sprint + eighty, "question")} answered${split}`,
  };
}

/** Sprint and 80 in 8 together. Their scores are never averaged or ranked against each other. */
export default function AllView({
  rounds,
  attempts,
  dayStreak,
  onOpenRound,
  onReviewAttempt,
}: AllViewProps) {
  const [allBests, setAllBests] = useState(false);
  const [allRounds, setAllRounds] = useState(false);

  const { entries, overview, activity, operations, brackets, quiz } = useMemo(() => {
    const entries = scoreEntries(rounds, attempts);
    return {
      entries,
      overview: overviewOf(entries),
      activity: activityByDay(entries, ACTIVITY_DAYS),
      operations: operationTotals(rounds, attempts),
      brackets: sprintBrackets(rounds),
      quiz: overviewStats(attempts),
    };
  }, [attempts, rounds]);

  const both = rounds.length > 0 && attempts.length > 0;
  const legend: readonly (readonly [BarKind, string])[] = [
    ["right", "Sprint"],
    ["wrong", "80 in 8"],
  ];
  const recentAnswers = activity.reduce((sum, day) => sum + day.sprint + day.eighty, 0);

  const bestAttempt = attempts.find((attempt) => attempt.id === quiz.bestAttemptId);
  const bests: Best[] = brackets.map(({ key, label, rounds: played, best }) => ({
    key,
    label,
    rounds: played.length,
    score: best.score,
    endedAt: best.endedAt,
    open: () => onOpenRound(best.id),
  }));
  if (bestAttempt) {
    bests.unshift({
      key: "eighty",
      label: "80 in 8",
      rounds: attempts.length,
      score: bestAttempt.score,
      endedAt: bestAttempt.endedAt,
      open: () => onReviewAttempt(bestAttempt),
    });
  }

  const openEntry = (id: string) => {
    const attempt = attempts.find((candidate) => candidate.id === id);
    if (attempt) onReviewAttempt(attempt);
    else onOpenRound(id);
  };

  return (
    <>
      <Kpis
        items={[
          ["Accuracy", overview.accuracy === null ? "—" : formatPercent(overview.accuracy)],
          ["Avg time", formatResponseTime(overview.averageResponseTimeMs)],
          ["Rounds", overview.rounds.toLocaleString()],
          ["Practice time", formatPracticeTime(overview.practiceMs)],
          ["Day streak", dayStreak],
          ...(bestAttempt ? [["Best 80 in 8", formatScore(bestAttempt.score)] as const] : []),
        ]}
        lead={["Questions answered", overview.answered.toLocaleString()]}
      />
      <div className="dash">
        <section className="slab c8">
          <div className="head">
            <div>
              <h2>Activity per day</h2>
              <p>Questions answered in these rounds over the last {ACTIVITY_DAYS} days.</p>
            </div>
            {both ? <BarLegend items={legend} /> : null}
          </div>
          {recentAnswers > 0 ? (
            <BarChart
              height={360}
              rows={activity.map((day) => activityRow(day, both))}
              summary={`${countOf(recentAnswers, "question")} answered over the last ${ACTIVITY_DAYS} days.`}
              xTitle="Day"
              yTitle="Questions"
            />
          ) : (
            <p className="empty">None of these rounds are from the last {ACTIVITY_DAYS} days.</p>
          )}
        </section>

        <section className="slab c4">
          <h2>Operations</h2>
          <p>Accuracy and average time per answer{both ? ", both games together" : ""}.</p>
          <OperationList totals={operations} />
        </section>

        <section className="slab c5 bests">
          <div className="head">
            <div>
              <h2>Personal bests</h2>
              <p>Best score in this range for each category and round length.</p>
            </div>
          </div>
          <ScoreTable
            caption="Personal bests"
            head={
              <>
                <th scope="col">Round</th>
                <th className="n optional" scope="col">Played</th>
                <th className="n" scope="col">Best</th>
                <th className="n" scope="col">Date</th>
              </>
            }
          >
            {(allBests ? bests : bests.slice(0, COLLAPSED_ROWS)).map((best) => (
              <tr key={best.key}>
                <td>{best.label}</td>
                <td className="n optional">{best.rounds}</td>
                <td className="n strong">{formatScore(best.score)}</td>
                <td className="n date">{formatShortDate(best.endedAt)}</td>
                <td className="n">
                  <OpenButton onClick={best.open} what={`the best ${best.label} round`} />
                </td>
              </tr>
            ))}
          </ScoreTable>
          <ShowAll count={bests.length} expanded={allBests} onChange={setAllBests} />
        </section>

        <section className="slab c7">
          <div className="head">
            <div>
              <h2>Latest rounds</h2>
              <p>
                {rounds.length > 0 ? "Sprint scores count correct answers. " : null}
                {attempts.length > 0 ? "80 in 8 scores are after penalties." : null}
              </p>
            </div>
          </div>
          <ScoreTable
            caption="Latest rounds"
            head={
              <>
                <th scope="col">Round</th>
                <th className="n" scope="col">Score</th>
                <th className="n" scope="col">Accuracy</th>
                <th className="n optional" scope="col">Answered</th>
                <th className="n" scope="col">Date</th>
              </>
            }
          >
            {(allRounds ? entries : entries.slice(0, COLLAPSED_ROWS)).map((entry) => (
              <tr key={entry.id}>
                <td>{entry.label}</td>
                <td className="n strong">{formatScore(entry.score)}</td>
                <td className="n">{formatAccuracy(entry)}</td>
                <td className="n optional">{entry.answered}</td>
                <td className="n date">{formatShortDate(entry.endedAt)}</td>
                <td className="n">
                  <OpenButton
                    onClick={() => openEntry(entry.id)}
                    what={`${entry.label}, ${formatShortDate(entry.endedAt)}`}
                  />
                </td>
              </tr>
            ))}
          </ScoreTable>
          <ShowAll count={entries.length} expanded={allRounds} onChange={setAllRounds} />
        </section>
      </div>
    </>
  );
}
