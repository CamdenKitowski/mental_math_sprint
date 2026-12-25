"use client";

import { useId, useMemo, useState } from "react";
import BarChart from "../charts/bar-chart";
import {
  formatResponseTime,
  formatRunDate,
  formatShortDate,
  formatShortTime,
  shortDuration,
} from "../format";
import { DURATION_OPTIONS, compareLeaderboardRuns } from "../game-domain";
import { useSprintStore } from "../sprint-store";
import { Seg } from "../ui";
import { COLLAPSED_ROWS, OpenButton, ScoreTable, ShowAll, countOf, formatAccuracy } from "./sprint-parts";
import { bracketInCategory, sprintCategories } from "./stats";
import type { SprintBracket, SprintRound } from "./types";

/** More bars than this are too thin to read or tap on a phone. */
const CHART_ROUNDS = 60;

type RankedRound = SprintRound & { rank: number };

const COLUMNS: readonly {
  label: string;
  optional?: boolean;
  value: (round: RankedRound) => number;
}[] = [
  { label: "Rank", value: ({ rank }) => rank },
  { label: "Score", value: ({ score }) => score },
  { label: "Accuracy", value: ({ accuracy }) => accuracy },
  { label: "Answered", optional: true, value: ({ answered }) => answered },
  { label: "Date", value: ({ endedAt }) => Date.parse(endedAt) },
];

function Ranking({ bracket, onOpenRound }: { bracket: SprintBracket; onOpenRound: (id: string) => void }) {
  const [sort, setSort] = useState({ column: 0, ascending: true });
  const [expanded, setExpanded] = useState(false);

  const { value } = COLUMNS[sort.column];
  const sorted = [...bracket.rounds]
    .sort(compareLeaderboardRuns)
    .map((round, index) => ({ ...round, rank: index + 1 }))
    .sort((a, b) => (value(a) - value(b)) * (sort.ascending ? 1 : -1));

  return (
    <section className="slab">
      <h3>Ranking</h3>
      <p>{countOf(sorted.length, "round")}, best score first.</p>
      <ScoreTable
        caption={`Ranking for ${bracket.label}`}
        head={COLUMNS.map(({ label, optional }, column) => {
          const active = column === sort.column;
          const classes = [column > 0 && "n", optional && "optional"].filter(Boolean).join(" ");
          return (
            <th
              aria-sort={active ? (sort.ascending ? "ascending" : "descending") : undefined}
              className={classes || undefined}
              key={label}
              scope="col"
            >
              <button
                className="sort"
                // Rank starts at the best; the others start at their highest or newest.
                onClick={() =>
                  setSort({ column, ascending: active ? !sort.ascending : column === 0 })
                }
                type="button"
              >
                {label}
              </button>
            </th>
          );
        })}
      >
        {(expanded ? sorted : sorted.slice(0, COLLAPSED_ROWS)).map((round) => (
          <tr className={round.rank === 1 ? "first" : undefined} key={round.id}>
            <td>{round.rank}</td>
            <td className="n strong">{round.score}</td>
            <td className="n">{formatAccuracy(round)}</td>
            <td className="n optional">{round.answered}</td>
            <td className="n date">
              {formatShortDate(round.endedAt)}{" "}
              <span className="note">{formatShortTime(round.endedAt)}</span>
            </td>
            <td className="n">
              <OpenButton
                onClick={() => onOpenRound(round.id)}
                what={`rank ${round.rank}, ${formatRunDate(round.endedAt)}`}
              />
            </td>
          </tr>
        ))}
      </ScoreTable>
      <ShowAll count={sorted.length} expanded={expanded} onChange={setExpanded} />
    </section>
  );
}

/** "4:03" without AM or PM: axis labels are narrow and the tooltip has it in full. */
function clockLabel(isoDate: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .formatToParts(new Date(isoDate))
    .filter(({ type }) => type !== "dayPeriod")
    .map(({ value }) => value)
    .join("")
    .trim();
}

function toSeconds(milliseconds: number): number {
  return milliseconds / 1000;
}

function ScoreOverTime({ bracket }: { bracket: SprintBracket }) {
  const { rounds, best, latest } = bracket;
  const average = Math.round(bracket.averageScore);
  // Only the bars are limited: best and average still count every round in range.
  const drawn = rounds.slice(-CHART_ROUNDS);
  const capped = drawn.length < rounds.length;
  const drawnText = `${capped ? "the latest " : ""}${countOf(drawn.length, "round")}`;
  const timed = drawn.filter((round) => round.averageResponseTimeMs !== null);

  // Rounds all from one day are told apart by time.
  const day = formatShortDate(latest.endedAt);
  const sameDay =
    drawn.length > 1 && drawn.every(({ endedAt }) => formatShortDate(endedAt) === day);
  const labelOf = ({ endedAt }: SprintRound) =>
    sameDay ? clockLabel(endedAt) : formatShortDate(endedAt);
  const xTitle = sameDay ? `Time played, ${day}` : "Date played";

  let note = "Only one round so far.";
  if (capped) {
    note = `Correct answers in your latest ${CHART_ROUNDS} rounds. The dashed line is your average over all ${rounds.length.toLocaleString()}: ${average}.`;
  } else if (rounds.length > 1) {
    note = `Correct answers in each round. The dashed line is your average, ${average}.`;
  }

  return (
    <section className="slab">
      <h3>Score over time</h3>
      <p>{note}</p>
      <BarChart
        average={rounds.length > 1 ? bracket.averageScore : null}
        height={270}
        rows={drawn.map((round) => ({
          key: round.id,
          label: labelOf(round),
          segments: [[round.score, "right"]],
          tip: `${formatRunDate(round.endedAt)}\n${round.score} correct, ${round.incorrect} wrong\n${formatAccuracy(round)} accuracy`,
        }))}
        showValues
        summary={`Scores in ${drawnText} of ${bracket.label}. Best ${best.score}, average ${average}, latest ${latest.score}${capped ? `, over all ${countOf(rounds.length, "round")}` : ""}.`}
        xTitle={xTitle}
        yTitle="Correct answers"
      />
      {timed.length > 0 ? (
        <>
          <h4>Time per answer</h4>
          <BarChart
            height={250}
            rows={timed.map((round) => ({
              key: round.id,
              label: labelOf(round),
              segments: [[toSeconds(round.averageResponseTimeMs!), "right"]],
              over: toSeconds(round.averageResponseTimeMs!).toFixed(1),
              tip: `${formatRunDate(round.endedAt)}\n${formatResponseTime(round.averageResponseTimeMs)} average`,
            }))}
            showValues
            summary={`Average seconds per answer in ${drawnText} of ${bracket.label}.`}
            unit="s"
            xTitle={xTitle}
            yTitle="Average time"
          />
        </>
      ) : null}
    </section>
  );
}

interface BracketPickerProps {
  /** Most played first. */
  brackets: readonly SprintBracket[];
  bracket: SprintBracket;
  onPick: (key: string) => void;
}

/** Category first, then length. Lengths never played in the category stay in place, dimmed. */
function BracketPicker({ brackets, bracket, onPick }: BracketPickerProps) {
  const categories = useMemo(() => sprintCategories(brackets), [brackets]);
  const category = categories.find(({ id }) => id === bracket.categoryId)!;
  const inCategory = new Map(category.brackets.map((option) => [option.duration, option]));

  return (
    <div className="picker">
      <span aria-hidden="true" className="note">
        Category
      </span>
      <Seg
        legend="Category"
        onChange={(id) => {
          const next = categories.find((option) => option.id === id)!;
          onPick(bracketInCategory(next, bracket.duration).key);
        }}
        options={categories.map(({ id, label }) => [id, label])}
        value={category.id}
      />
      <span aria-hidden="true" className="note">
        Length
      </span>
      <Seg
        legend="Round length"
        onChange={(duration) => onPick(inCategory.get(duration)!.key)}
        options={DURATION_OPTIONS.map((duration) => [duration, shortDuration(duration)])}
        unavailable={DURATION_OPTIONS.filter((duration) => !inCategory.has(duration))}
        value={bracket.duration}
      />
    </div>
  );
}

interface SprintScoresProps {
  /** In the selected range, most played first. */
  brackets: readonly SprintBracket[];
  /** The one on show. */
  bracket: SprintBracket;
  onOpenRound: (id: string) => void;
}

/** Ranking, scores and speed for one category and round length, picked above them. */
export default function SprintScores({
  brackets,
  bracket,
  onOpenRound,
}: SprintScoresProps) {
  const titleId = useId();
  const { pickBracket } = useSprintStore();

  return (
    <section aria-labelledby={titleId} className="scores">
      <div className="scores-head">
        <h2 id={titleId}>Sprint scores</h2>
        <BracketPicker bracket={bracket} brackets={brackets} onPick={pickBracket} />
      </div>
      {/* Keyed so sorting and "Show all" start over for each list. */}
      <Ranking bracket={bracket} key={bracket.key} onOpenRound={onOpenRound} />
      <ScoreOverTime bracket={bracket} />
    </section>
  );
}
