"use client";

import { useMemo } from "react";
import BarChart, { BarLegend } from "../charts/bar-chart";
import {
  FOCUS_MIN_ANSWERS,
  type FocusResult,
  pickFocusAreas,
} from "../eighty/insight-helpers";
import { KIND_LABELS, OPERATION_LABELS, OPERATION_SYMBOLS } from "../eighty/labels";
import MathText from "../eighty/math-text";
import {
  attemptSeries,
  overviewStats,
  paceByBlock,
  recentMisses,
  responseTimeDistribution,
  skillBreakdown,
} from "../eighty/stats";
import {
  EIGHTY_DURATION_SECONDS,
  EIGHTY_NUMBER_KINDS,
  EIGHTY_OPERATIONS,
  EIGHTY_QUESTION_COUNT,
  type AttemptPoint,
  type MissedQuestion,
  type OverviewStats,
  type PaceBlock,
  type ResponseTimeBucket,
  type SkillStats,
} from "../eighty/types";
import { formatPercent, formatResponseTime, formatRunDate, formatShortDate } from "../format";
import { ClearAttempts, HistoryTable } from "./eighty-history";
import { Kpis, countOf, formatScore } from "./sprint-parts";
import type { EightyViewProps } from "./types";

const MISS_LIMIT = 12;
/** The average time that reaches the last question just as the clock runs out. */
const TARGET_SECONDS = EIGHTY_DURATION_SECONDS / EIGHTY_QUESTION_COUNT;

/** The dashboard's 80 in 8 view: every number and chart for the attempts in range. */
export default function EightyView({
  attempts,
  allAttempts,
  onReviewAttempt,
  onClearAttempts,
}: EightyViewProps) {
  const stats = useMemo(() => {
    const skills = skillBreakdown(attempts);
    return {
      overview: overviewStats(attempts),
      points: attemptSeries(attempts),
      skills,
      focus: pickFocusAreas(skills),
      buckets: responseTimeDistribution(attempts),
      pace: paceByBlock(attempts),
      misses: recentMisses(attempts, MISS_LIMIT),
    };
  }, [attempts]);
  // A streak is about today, not the selected range.
  const dayStreak = useMemo(() => overviewStats(allAttempts).currentDayStreak, [allAttempts]);

  const { overview } = stats;

  return (
    <>
      <Kpis
        items={[
          ["Best score", wholeScore(overview.bestScore)],
          ["Latest score", wholeScore(overview.latestScore)],
          ["Accuracy", overview.accuracy === null ? "—" : formatPercent(overview.accuracy)],
          ["Avg answered", wholeScore(overview.averageAnswered)],
          ["Avg time", formatResponseTime(overview.averageResponseTimeMs)],
          ["Attempts", overview.attemptCount],
          ["Day streak", dayStreak],
        ]}
        lead={["Average score", wholeScore(overview.averageScore)]}
      />
      <div className="dash">
        <section className="slab c8">
          <ScoreOverTime overview={overview} points={stats.points} />
          <Breakdown points={stats.points} />
        </section>
        <section className="slab c4">
          <FocusAreas focus={stats.focus} />
          <ResponseTimes buckets={stats.buckets} />
        </section>
        <section className="slab c7">
          <Skills focus={stats.focus} skills={stats.skills} />
        </section>
        <section className="slab c5">
          <Pace blocks={stats.pace} />
        </section>
        <section className="slab c6 recent-misses">
          <RecentMisses misses={stats.misses} />
        </section>
        <section className="slab c6">
          <h2>Attempt history</h2>
          <HistoryTable attempts={attempts} onReviewAttempt={onReviewAttempt} />
          <ClearAttempts count={allAttempts.length} onClearAttempts={onClearAttempts} />
        </section>
      </div>
    </>
  );
}

/** Bars drawn per chart. More than this gets too thin to read. */
const CHART_ATTEMPTS = 60;

/** A mean score to the nearest whole point. */
function wholeScore(value: number | null): string {
  return value === null ? "—" : formatScore(Math.round(value));
}

/** How the latest attempt compares with the best, and the recent average with the one before. */
function describeScores(overview: OverviewStats): string {
  const { attemptCount, averageScore, bestScore, latestScore, recentWindow } = overview;
  const { recentAverageScore, previousAverageScore } = overview;
  if (averageScore === null || bestScore === null || latestScore === null) return "";
  if (attemptCount === 1) return "Net score for your first attempt. Finish another to see a trend.";

  const sentences = [
    attemptCount > CHART_ATTEMPTS
      ? `Net score for your latest ${CHART_ATTEMPTS} attempts. The dashed line is your average over all ${attemptCount.toLocaleString()}, ${wholeScore(averageScore)}.`
      : `Net score for each attempt. The dashed line is your average, ${wholeScore(averageScore)}.`,
    latestScore === bestScore
      ? "Your latest matches your best."
      : `Your latest is ${bestScore - latestScore} below your best.`,
  ];
  // Only full windows compare fairly.
  if (
    attemptCount >= recentWindow * 2 &&
    recentAverageScore !== null &&
    previousAverageScore !== null
  ) {
    const change = recentAverageScore - previousAverageScore;
    const size = Math.abs(change).toFixed(1);
    sentences.push(
      size === "0.0"
        ? `The last ${recentWindow} average the same as the ${recentWindow} before.`
        : `The last ${recentWindow} average ${size} ${change > 0 ? "higher" : "lower"} than the ${recentWindow} before.`,
    );
  }
  return sentences.join(" ");
}

function penaltyNote({ wrongPenalty, unansweredPenalty }: AttemptPoint): string {
  const wrong = `−${wrongPenalty} per wrong answer`;
  return unansweredPenalty > 0 ? `${wrong}\n−${unansweredPenalty} per unanswered question` : wrong;
}

function ScoreOverTime({
  points,
  overview,
}: {
  points: readonly AttemptPoint[];
  overview: OverviewStats;
}) {
  const description = describeScores(overview);
  return (
    <>
      <h2>Score over time</h2>
      <p>{description}</p>
      <BarChart
        average={points.length > 1 ? overview.averageScore : null}
        height={260}
        rows={points.slice(-CHART_ATTEMPTS).map((point) => ({
          key: point.id,
          label: formatShortDate(point.endedAt),
          segments: [[point.score, "right"]],
          over: formatScore(point.score),
          tip: `${formatRunDate(point.endedAt)}\nNet score ${formatScore(point.score)}\n${penaltyNote(point)}`,
        }))}
        showValues
        summary={`Net score by attempt, oldest to newest. ${description}`}
        xTitle="Attempt date"
        yTitle="Net score"
      />
    </>
  );
}

function Breakdown({ points }: { points: readonly AttemptPoint[] }) {
  // Only older attempts can have skips.
  const hasSkips = points.slice(-CHART_ATTEMPTS).some(({ skippedCount }) => skippedCount > 0);
  return (
    <>
      <div className="head subhead">
        <h3>Attempt breakdown</h3>
        <BarLegend
          items={[
            ["right", "Correct"],
            ["wrong", "Wrong"],
            ...(hasSkips ? [["skip", "Skipped"] as const] : []),
            ["none", "Not reached"],
          ]}
        />
      </div>
      {points.length > CHART_ATTEMPTS ? <p>Your latest {CHART_ATTEMPTS} attempts.</p> : null}
      <BarChart
        height={260}
        rows={points.slice(-CHART_ATTEMPTS).map((point) => ({
          key: point.id,
          label: formatShortDate(point.endedAt),
          segments: [
            [point.correctCount, "right"],
            [point.incorrectCount, "wrong"],
            [point.skippedCount, "skip"],
            [point.unreachedCount, "none"],
          ],
          tip: [
            formatRunDate(point.endedAt),
            `${point.correctCount} correct`,
            `${point.incorrectCount} wrong`,
            ...(point.skippedCount > 0 ? [`${point.skippedCount} skipped`] : []),
            `${point.unreachedCount} not reached`,
          ].join("\n"),
        }))}
        summary={`Questions correct, wrong${hasSkips ? ", skipped" : ""} and not reached in each attempt.`}
        xTitle="Attempt date"
        yTitle="Questions"
      />
    </>
  );
}

function FocusAreas({ focus }: { focus: FocusResult }) {
  const { areas, note, pendingSkills } = focus;
  return (
    <>
      <h2>Focus areas</h2>
      <p>
        {note ?? `Your ${areas.length === 3 ? "three " : ""}least accurate ${areas.length === 1 ? "skill" : "skills"}.`}
      </p>
      {areas.length > 0 ? (
        <ol className="focus">
          {areas.map((skill) => (
            <li key={skill.key}>
              <b>{skill.label}</b>
              <strong>{formatPercent(skill.accuracy ?? 0)}</strong>
              <small>
                {skill.correct} of {skill.answered} correct
              </small>
              <small>{formatResponseTime(skill.averageResponseTimeMs)} each</small>
            </li>
          ))}
        </ol>
      ) : null}
      {areas.length > 0 && pendingSkills > 0 ? (
        <p className="note">
          {countOf(pendingSkills, "skill")} with fewer than {FOCUS_MIN_ANSWERS} answers left out.
        </p>
      ) : null}
    </>
  );
}

function ResponseTimes({ buckets }: { buckets: readonly ResponseTimeBucket[] }) {
  return (
    <>
      <div className="head subhead">
        <h3>Response time</h3>
        <BarLegend
          items={[
            ["right", "Correct"],
            ["wrong", "Wrong"],
          ]}
        />
      </div>
      <BarChart
        height={250}
        rows={buckets.map((bucket) => ({
          key: bucket.label,
          label: bucket.label.replace("s", ""),
          segments: [
            [bucket.correct, "right"],
            [bucket.incorrect, "wrong"],
          ],
          tip: `${bucket.label}\n${bucket.correct} correct\n${bucket.incorrect} wrong`,
        }))}
        summary="How many correct and wrong answers fell in each response time band."
        xTitle="Seconds to answer"
        yTitle="Answers"
      />
    </>
  );
}

function Skills({ skills, focus }: { skills: readonly SkillStats[]; focus: FocusResult }) {
  const focusKeys = new Set(focus.areas.map((skill) => skill.key));
  const someThin = skills.some(
    (skill) => skill.answered > 0 && skill.answered < FOCUS_MIN_ANSWERS,
  );
  return (
    <>
      <h2>Skills</h2>
      <p>
        Accuracy, with average time per question.
        {focusKeys.size > 0 ? " Blue marks your focus areas." : ""}
        {someThin ? ` A count means fewer than ${FOCUS_MIN_ANSWERS} answers.` : ""}
      </p>
      <table aria-label="Accuracy by skill" className="skills">
        <thead>
          <tr>
            <th scope="col">Numbers</th>
            {EIGHTY_OPERATIONS.map((operation) => (
              <th key={operation} scope="col">
                <span aria-hidden="true" className="sg">
                  {OPERATION_SYMBOLS[operation]}
                </span>
                {OPERATION_LABELS[operation]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {EIGHTY_NUMBER_KINDS.map((kind) => (
            <tr key={kind}>
              <th scope="row">{KIND_LABELS[kind]}</th>
              {EIGHTY_OPERATIONS.map((operation) => {
                const skill = skills.find(
                  (candidate) => candidate.kind === kind && candidate.operation === operation,
                );
                return (
                  <td data-op={OPERATION_LABELS[operation]} key={operation}>
                    {skill && skill.accuracy !== null ? (
                      <SkillCell accuracy={skill.accuracy} low={focusKeys.has(skill.key)} skill={skill} />
                    ) : (
                      "—"
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function SkillCell({
  skill,
  accuracy,
  low,
}: {
  skill: SkillStats;
  accuracy: number;
  low: boolean;
}) {
  const time = formatResponseTime(skill.averageResponseTimeMs);
  return (
    <>
      <span className="cellnum">
        <b>{formatPercent(accuracy)}</b>
        <small>{time}</small>
      </span>
      <span
        className={low ? "meter low" : "meter"}
        data-tip={`${skill.label}\n${skill.correct} of ${skill.answered} correct\n${time} average`}
      >
        <i style={{ width: `${accuracy}%` }} />
      </span>
      {skill.answered < FOCUS_MIN_ANSWERS ? (
        <small>{countOf(skill.answered, "answer")}</small>
      ) : null}
    </>
  );
}

function Pace({ blocks }: { blocks: readonly PaceBlock[] }) {
  return (
    <>
      <h2>Pace through the quiz</h2>
      <p>
        Average time in each block of ten questions. The dashed line is {TARGET_SECONDS} seconds, the
        pace that reaches all {EIGHTY_QUESTION_COUNT}.
      </p>
      <BarChart
        average={TARGET_SECONDS}
        height={280}
        rows={blocks.map((block) => {
          const time = block.averageResponseTimeMs;
          return {
            key: block.label,
            label: block.label,
            segments: [[(time ?? 0) / 1000, "right"]],
            over: time === null ? "—" : (time / 1000).toFixed(1),
            tip:
              time === null || block.accuracy === null
                ? `Questions ${block.label}\nNone answered`
                : `Questions ${block.label}\n${formatResponseTime(time)} average\n${formatPercent(block.accuracy)} accuracy\n${countOf(block.answered, "answer")}`,
          };
        })}
        showValues
        summary={`Average seconds per question through the quiz, against a target of ${TARGET_SECONDS}.`}
        unit="s"
        xTitle="Question number"
        yTitle="Average time"
      />
    </>
  );
}

function RecentMisses({ misses }: { misses: readonly MissedQuestion[] }) {
  return (
    <>
      <h2>Recent misses</h2>
      {misses.length === 0 ? (
        <p className="empty">No misses in these attempts.</p>
      ) : (
        <table>
          <caption className="visually-hidden">Your latest wrong answers, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Question</th>
              <th className="n" scope="col">
                You chose
              </th>
              <th className="n" scope="col">
                Answer
              </th>
              <th className="n" scope="col">
                Time
              </th>
              <th className="n" scope="col">
                Date
              </th>
            </tr>
          </thead>
          <tbody>
            {misses.map((miss) => (
              <tr key={`${miss.attemptId}-${miss.questionNumber}`}>
                <td className="strong">
                  <MathText text={miss.prompt} />
                </td>
                <td className="n bad">
                  <MathText text={miss.chosenAnswer || "—"} />
                </td>
                <td className="n">
                  <MathText text={miss.correctAnswer || "—"} />
                </td>
                <td className="n">{formatResponseTime(miss.responseTimeMs)}</td>
                <td className="n">{formatShortDate(miss.endedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
