"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  categoryDisplayLabels,
  getCategory,
  listLeaderboardCategories,
  type CategoryId,
  type RoundCategory,
} from "./categories";
import BarChart from "./charts/bar-chart";
import { sprintRoundFromRun } from "./dashboard/stats";
import type { SprintRound } from "./dashboard/types";
import {
  durationAdjective,
  formatPercent,
  formatShortDate,
  formatShortTime,
  shortDuration,
} from "./format";
import { DURATION_OPTIONS, compareLeaderboardRuns, type DurationSeconds } from "./game-domain";
import { useNav } from "./nav";
import Screen from "./screen";
import type { ScoresScreenProps } from "./screen-types";
import { useOpenRound, useSprintStore } from "./sprint-store";
import { Seg } from "./ui";

/** Rows shown before "Show all" is used. */
const COLLAPSED_ROWS = 10;
/** More bars than this are too thin to point at on a phone. */
const MAX_TREND_ROUNDS = 40;
/** How long "Cleared N rounds." stays visible. */
const STATUS_TIMEOUT_MS = 4000;

const LENGTHS = DURATION_OPTIONS.map((duration) => [duration, shortDuration(duration)] as const);

type RankedRound = SprintRound & { rank: number };

const COLUMNS: readonly { label: string; value: (round: RankedRound) => number }[] = [
  { label: "Rank", value: ({ rank }) => rank },
  { label: "Score", value: ({ correct }) => correct },
  { label: "Accuracy", value: ({ accuracy }) => accuracy },
  { label: "Attempted", value: ({ answered }) => answered },
  { label: "Date", value: ({ endedAt }) => Date.parse(endedAt) },
];

function roundsLabel(count: number): string {
  return `${count} ${count === 1 ? "round" : "rounds"}`;
}

interface CategoryPickerProps {
  categories: readonly RoundCategory[];
  labels: ReadonlyMap<CategoryId, string>;
  value: CategoryId;
  onChange: (category: CategoryId) => void;
  duration: DurationSeconds;
  /** Categories with at least one round of this length. */
  played: ReadonlySet<CategoryId>;
}

/** Presets as joined choices; a player's own setups, which can be many and long, in a menu. */
function CategoryPicker({
  categories,
  labels,
  value,
  onChange,
  duration,
  played,
}: CategoryPickerProps) {
  const presets = categories.filter((category) => category.preset);
  const others = categories.filter((category) => !category.preset);
  const otherPicked = others.some(({ id }) => id === value);
  const groups = [
    [`With ${durationAdjective(duration)} rounds`, others.filter(({ id }) => played.has(id))],
    ["Other lengths only", others.filter(({ id }) => !played.has(id))],
  ] as const;

  return (
    <>
      <Seg
        legend="Category"
        onChange={onChange}
        options={presets.map(({ id, label }) => [id, label] as const)}
        value={value}
      />
      {others.length > 0 ? (
        <span className={otherPicked ? "pick on" : "pick"}>
          <select
            aria-label="Other setups"
            onChange={(event) => onChange(event.target.value as CategoryId)}
            value={otherPicked ? value : ""}
          >
            <option disabled hidden value="">
              Other setups
            </option>
            {groups.map(([label, group]) =>
              group.length > 0 ? (
                <optgroup key={label} label={label}>
                  {group.map(({ id }) => (
                    <option key={id} value={id}>
                      {labels.get(id)}
                    </option>
                  ))}
                </optgroup>
              ) : null,
            )}
          </select>
        </span>
      ) : null}
    </>
  );
}

/** "Dec 16", with the year only when it isn't this one. */
function dayLabel(isoDate: string): string {
  const date = new Date(isoDate);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(date);
}

interface RankingProps {
  /** Best first. */
  rounds: readonly SprintRound[];
  title: string;
  description: string;
  onOpen: (id: string) => void;
}

function Ranking({ rounds, title, description, onOpen }: RankingProps) {
  const tableId = useId();
  const [sort, setSort] = useState({ column: 0, ascending: true });
  const [expanded, setExpanded] = useState(false);

  const { value } = COLUMNS[sort.column];
  const sorted = rounds
    .map((round, index) => ({ ...round, rank: index + 1 }))
    .sort((a, b) => (value(a) - value(b)) * (sort.ascending ? 1 : -1));
  const shown = expanded ? sorted : sorted.slice(0, COLLAPSED_ROWS);

  return (
    <section className="slab">
      <h2>{title}</h2>
      <p>
        {roundsLabel(rounds.length)} · {description}
      </p>
      <div className="scroll">
        <table className="ranking" id={tableId}>
          <caption className="visually-hidden">{title}</caption>
          <thead>
            <tr>
              {COLUMNS.map(({ label }, column) => {
                const active = column === sort.column;
                return (
                  <th
                    aria-sort={active ? (sort.ascending ? "ascending" : "descending") : undefined}
                    className={column > 0 ? "n" : undefined}
                    key={label}
                    scope="col"
                  >
                    <button
                      className="sort"
                      onClick={() => setSort({ column, ascending: !active || !sort.ascending })}
                      type="button"
                    >
                      {label}
                    </button>
                  </th>
                );
              })}
              <th className="n" scope="col">
                <span className="visually-hidden">Log</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((round) => {
              const day = dayLabel(round.endedAt);
              const time = formatShortTime(round.endedAt);
              return (
                <tr className={round.rank === 1 ? "first" : undefined} key={round.id}>
                  <td>{round.rank}</td>
                  <td className="n strong">{round.correct}</td>
                  <td className="n">{formatPercent(round.accuracy)}</td>
                  <td className="n">{round.answered}</td>
                  <td className="n date">
                    {day} <span className="note">{time}</span>
                  </td>
                  <td className="n">
                    <button
                      aria-label={`View log, ${day}, ${time}`}
                      className="link"
                      onClick={() => onOpen(round.id)}
                      type="button"
                    >
                      View log
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rounds.length > COLLAPSED_ROWS ? (
        <button
          aria-controls={tableId}
          aria-expanded={expanded}
          className="btn more"
          onClick={() => setExpanded(!expanded)}
          type="button"
        >
          {expanded ? `Show ${COLLAPSED_ROWS}` : `Show all ${rounds.length}`}
        </button>
      ) : null}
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

/** `rounds` may come in any order. */
function Trend({ rounds, title }: { rounds: readonly SprintRound[]; title: string }) {
  const line = [...rounds]
    .sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt))
    .slice(-MAX_TREND_ROUNDS);
  const latest = line[line.length - 1];
  const best = Math.max(...line.map(({ correct }) => correct));
  const bestId = line.findLast(({ correct }) => correct === best)?.id;
  const trimmed = rounds.length > line.length;
  // Rounds all from one day are told apart by time.
  const day = formatShortDate(latest.endedAt);
  const sameDay = line.length > 1 && line.every(({ endedAt }) => formatShortDate(endedAt) === day);

  let note = "Only one round so far.";
  if (line.length > 1) {
    note = trimmed
      ? `Your last ${line.length} rounds, oldest to newest. The dashed line is the best of them, ${best}. Hover over or tap a bar for its score.`
      : `Oldest to newest. The dashed line is your best, ${best}. Hover over or tap a bar for its score.`;
  }

  return (
    <section className="slab">
      <h2>Score trend</h2>
      <p>{note}</p>
      <BarChart
        average={line.length > 1 ? best : null}
        height={330}
        rows={line.map((round) => ({
          key: round.id,
          label: sameDay ? clockLabel(round.endedAt) : formatShortDate(round.endedAt),
          segments: [[round.correct, "right"]],
          tip: `${formatShortDate(round.endedAt)}, ${formatShortTime(round.endedAt)}\n${round.correct} correct, ${formatPercent(round.accuracy)} accuracy`,
          over: round.id === bestId && line.length > 1 ? `Best ${best}` : undefined,
        }))}
        showValues
        summary={`Score trend for ${title}, ${roundsLabel(line.length)}. Latest ${latest.correct}, best ${best}.`}
        xTitle={sameDay ? `Time played, ${day}` : "Date played"}
        yTitle="Correct answers"
      />
    </section>
  );
}

type ClearTarget = "bracket" | "all";

interface ClearHistoryProps {
  /** The picked category and length, e.g. "Classic, 1 min". */
  bracketName: string;
  bracketCount: number;
  totalCount: number;
  onClear: (target: ClearTarget) => Promise<number | null>;
  /** Takes focus once nothing is left to clear and the button is gone. */
  headingRef: RefObject<HTMLHeadingElement | null>;
}

function ClearHistory({
  bracketName,
  bracketCount,
  totalCount,
  onClear,
  headingRef,
}: ClearHistoryProps) {
  const titleId = useId();
  const textId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<ClearTarget>("bracket");
  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cleared, setCleared] = useState<number | null>(null);

  useEffect(() => {
    if (cleared === null) return;
    const timer = window.setTimeout(() => setCleared(null), STATUS_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [cleared]);

  useEffect(() => {
    if (cleared !== null && totalCount === 0) headingRef.current?.focus();
  }, [cleared, headingRef, totalCount]);

  const count = target === "all" ? totalCount : bracketCount;

  const show = () => {
    dialogRef.current?.showModal();
    // Start on the safe choice.
    keepRef.current?.focus();
  };

  const open = () => {
    setTarget(bracketCount > 0 ? "bracket" : "all");
    setFailed(false);
    setCleared(null);
    show();
  };

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    setFailed(false);
    const deleted = await onClear(target).catch(() => null);
    setClearing(false);
    if (deleted === null) {
      setFailed(true);
      // A second Escape closes a dialog whatever onCancel says.
      if (!dialogRef.current?.open) show();
      return;
    }
    setCleared(deleted);
    dialogRef.current?.close();
  };

  return (
    <div className="clear">
      {totalCount > 0 ? (
        <button aria-haspopup="dialog" className="btn" onClick={open} ref={openerRef} type="button">
          Clear history
        </button>
      ) : null}
      <p role="status">{cleared === null ? "" : `Cleared ${roundsLabel(cleared)}.`}</p>

      <dialog
        aria-describedby={textId}
        aria-labelledby={titleId}
        className="confirm-clear"
        onCancel={(event) => {
          if (clearing) event.preventDefault();
        }}
        onClose={() => (openerRef.current ?? headingRef.current)?.focus()}
        ref={dialogRef}
      >
        <h2 id={titleId}>Clear {roundsLabel(count)}?</h2>
        <p id={textId}>
          {target === "all"
            ? "This deletes every saved Sprint round, in all categories and lengths,"
            : `This deletes every round in ${bracketName},`}{" "}
          and the missed problems logged from them. It can’t be undone.
        </p>
        {bracketCount > 0 && totalCount > bracketCount ? (
          <Seg
            legend="Rounds to clear"
            onChange={(next) => {
              if (!clearing) setTarget(next);
            }}
            options={[
              ["bracket", `This list (${bracketCount})`],
              ["all", `Everything (${totalCount})`],
            ]}
            value={target}
          />
        ) : null}
        <div className="acts">
          <button
            aria-disabled={clearing}
            className="btn hot"
            onClick={() => void clear()}
            type="button"
          >
            Clear {roundsLabel(count)}
          </button>
          <button
            aria-disabled={clearing}
            className="btn"
            onClick={() => {
              if (!clearing) dialogRef.current?.close();
            }}
            ref={keepRef}
            type="button"
          >
            Keep them
          </button>
        </div>
        <p className="outcome" role="status">
          {clearing ? "Clearing…" : failed ? "Couldn’t clear history. Try again." : ""}
        </p>
      </dialog>
    </div>
  );
}

export default function ScoresScreen({
  category,
  duration,
  historyNotice,
  onCategoryChange,
  onClearHistory,
  onDurationChange,
  runs,
}: ScoresScreenProps) {
  const { navigate } = useNav();
  const { rounds: savedRounds, roundsStatus, viewRun } = useSprintStore();
  const openSavedRound = useOpenRound();
  const [openFailed, setOpenFailed] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  // "View log" can be far down a long list, out of sight of the notice.
  useEffect(() => {
    if (openFailed) noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [openFailed]);

  // `runs` is a capped selection, so older rounds would be missing from it.
  const rounds = roundsStatus === "ok" ? savedRounds : runs.map(sprintRoundFromRun);
  const loading = roundsStatus === "loading" && rounds.length === 0;

  const categories = listLeaderboardCategories(runs, category);
  const labels = categoryDisplayLabels(categories);
  const { label, description } = getCategory(category);
  const title = `${label}, ${shortDuration(duration)}`;

  const inCategory = rounds.filter((round) => round.categoryId === category);
  const ranked = inCategory.filter((round) => round.duration === duration).sort(compareLeaderboardRuns);
  const otherLengths = DURATION_OPTIONS.filter((option) =>
    inCategory.some((round) => round.duration === option),
  );

  let emptyText = "No rounds yet. Play one and it will show up here.";
  if (roundsStatus === "unavailable") emptyText = "Your saved rounds couldn’t be loaded.";
  if (otherLengths.length > 0) emptyText = "No rounds of this length yet. You have some at:";

  const openRound = async (id: string) => {
    setOpenFailed(false);
    if (!(await openSavedRound(id))) setOpenFailed(true);
  };

  return (
    <Screen labelledBy="scores-title" name="scores" title="Scores">
      <div className="top">
        <h1 className="title" id="scores-title" ref={headingRef} tabIndex={-1}>
          Scores
        </h1>
        <div className="filters">
          <CategoryPicker
            categories={categories}
            duration={duration}
            labels={labels}
            onChange={onCategoryChange}
            played={
              new Set(
                rounds
                  .filter((round) => round.duration === duration)
                  .map((round) => round.categoryId),
              )
            }
            value={category}
          />
          <Seg
            legend="Round length"
            onChange={onDurationChange}
            options={LENGTHS}
            value={duration}
          />
        </div>
      </div>

      <div className="scores-notice" ref={noticeRef} role="status">
        {historyNotice ? <p>{historyNotice}</p> : null}
        {roundsStatus === "unavailable" && !historyNotice ? (
          <p>Some older rounds couldn’t be loaded, so these lists may be incomplete.</p>
        ) : null}
        {openFailed ? <p>Couldn’t open that round. Try again.</p> : null}
      </div>

      {ranked.length > 0 ? (
        // Keyed so sorting and "Show all" start over for each list.
        <div className="scores" key={`${category}:${duration}`}>
          <Ranking
            description={description}
            onOpen={(id) => void openRound(id)}
            rounds={ranked}
            title={title}
          />
          <Trend rounds={ranked} title={title} />
        </div>
      ) : (
        <div className="slab">
          <h2>{loading ? "Loading your scores…" : title}</h2>
          {loading ? null : (
            <>
              <p className="empty">{emptyText}</p>
              <div className="acts">
                {otherLengths.map((option) => (
                  <button
                    className="btn"
                    key={option}
                    onClick={() => {
                      onDurationChange(option);
                      // This button is about to go.
                      headingRef.current?.focus();
                    }}
                    type="button"
                  >
                    {shortDuration(option)}
                  </button>
                ))}
                <button
                  className="btn hot"
                  onClick={() => {
                    // Setup, not the results of a round opened earlier.
                    viewRun(null);
                    navigate("sprint");
                  }}
                  type="button"
                >
                  Go to Sprint
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <ClearHistory
        bracketCount={ranked.length}
        bracketName={`${labels.get(category) ?? label}, ${shortDuration(duration)}`}
        headingRef={headingRef}
        onClear={(target) =>
          onClearHistory(target === "all" ? undefined : { categoryId: category, duration })
        }
        totalCount={rounds.length}
      />
    </Screen>
  );
}
