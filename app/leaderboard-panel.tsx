"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  DURATION_OPTIONS,
  getLeaderboardForDuration,
  type GameRun,
} from "./game-domain";
import {
  listLeaderboardCategories,
  getCategory,
  getRunCategory,
  runsInBracket,
  type CategoryId,
} from "./categories";
import {
  compactDurationLabel,
  durationAdjective,
  formatPercent,
  formatRunDate,
  formatShortDate,
} from "./format";
import ScoreTrend from "./score-trend";
import type { LeaderboardPanelProps } from "./screen-types";

/** Rows shown before the "Show all" toggle is used. */
const COLLAPSED_ROWS = 5;
/** How long the "Cleared N rounds." confirmation stays visible. */
const STATUS_TIMEOUT_MS = 4000;
/** Rows past this index share the last stagger delay. */
const MAX_STAGGER_ROWS = 10;

type SortValue = string | number | null;
type SortColumn<T> = { label: string; value: (row: T) => SortValue };
type RankedRun = { run: GameRun; rank: number };
type ClearTarget = "bracket" | "all";

function useTableSort<T>(rows: T[], columns: SortColumn<T>[]) {
  const [field, setField] = useState(0);
  const [direction, setDirection] = useState<"ascending" | "descending">("ascending");
  const sortedRows = [...rows].sort((a, b) => {
    const left = columns[field].value(a);
    const right = columns[field].value(b);
    // Missing values stay last in either direction.
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    const comparison =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right), undefined, { numeric: true });
    return direction === "ascending" ? comparison : -comparison;
  });
  function sortBy(nextField: number) {
    setDirection(
      field === nextField && direction === "ascending" ? "descending" : "ascending",
    );
    setField(nextField);
  }
  return { sortedRows, sortBy, field, direction };
}

const COLUMNS: SortColumn<RankedRun>[] = [
  { label: "Rank", value: ({ rank }) => rank },
  { label: "Score", value: ({ run }) => run.correctCount },
  { label: "Accuracy", value: ({ run }) => run.accuracy },
  { label: "Attempted", value: ({ run }) => run.attemptedCount },
  { label: "Completed", value: ({ run }) => Date.parse(run.endedAt) || 0 },
];

function roundsLabel(count: number): string {
  return `${count} ${count === 1 ? "round" : "rounds"}`;
}

/** Inline style carrying a CSS custom property (React's types omit them). */
function cssVars(vars: Record<`--${string}`, string | number>): CSSProperties {
  return vars as CSSProperties;
}

function SortArrow({ direction }: { direction: "ascending" | "descending" }) {
  return (
    <svg
      className="table-sort-arrow"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        d={
          direction === "ascending"
            ? "M6 10V2M2.5 5.5 6 2l3.5 3.5"
            : "M6 2v8M2.5 6.5 6 10l3.5-3.5"
        }
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      className="leaderboard-clear-icon"
      fill="none"
      height="14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 16 16"
      width="14"
    >
      <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.1a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.75 7v4M9.25 7v4" />
    </svg>
  );
}

export default function LeaderboardPanel({
  category,
  duration,
  historyNotice,
  onCategoryChange,
  onClearHistory,
  onDurationChange,
  onViewRun,
  runs,
  viewedRunId,
}: LeaderboardPanelProps) {
  const tableId = useId();
  const dialogTitleId = useId();
  const dialogDescriptionId = useId();
  const bracketKey = `${category}:${duration}`;
  const selectedCategory = getCategory(category);
  const bracketLabel = `${selectedCategory.label} · ${durationAdjective(duration)}`;

  // Expansion is remembered per bracket, so switching filters starts collapsed.
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = expandedFor === bracketKey;

  // ---------- Clear history ----------
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Set when a clear removed every run, so the Clear button is about to vanish. */
  const clearedAllRef = useRef(false);
  const [clearing, setClearing] = useState<ClearTarget | null>(null);
  const [clearError, setClearError] = useState(false);
  const [status, setStatus] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), STATUS_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  const durationRuns = runs.filter((run) => run.duration === duration);
  const categoryCounts = new Map<CategoryId, number>();
  for (const run of durationRuns) {
    const id = getRunCategory(run).id;
    categoryCounts.set(id, (categoryCounts.get(id) ?? 0) + 1);
  }

  const categoryOptions = listLeaderboardCategories(runs, category);
  const labelCounts = new Map<string, number>();
  for (const option of categoryOptions) {
    labelCounts.set(option.label, (labelCounts.get(option.label) ?? 0) + 1);
  }
  // Two custom setups can share a name (e.g. Addition 1–10 vs 2–100):
  // show their ranges so the chips are never identical.
  const chipLabel = (option: (typeof categoryOptions)[number]) =>
    (labelCounts.get(option.label) ?? 0) > 1
      ? `${option.label} · ${option.description}`
      : option.label;

  const bracketRuns = runsInBracket(runs, category, duration);
  const rankedRuns = getLeaderboardForDuration(bracketRuns, duration);
  const { sortedRows, sortBy, field, direction } = useTableSort(
    rankedRuns.map((run, index) => ({ run, rank: index + 1 })),
    COLUMNS,
  );

  const canCollapse = sortedRows.length > COLLAPSED_ROWS;
  let visibleRows = sortedRows;
  let pinnedRow: RankedRun | null = null;
  if (canCollapse && !expanded) {
    visibleRows = sortedRows.slice(0, COLLAPSED_ROWS);
    // Keep the run whose log is open visible even when it falls below the fold.
    if (viewedRunId && !visibleRows.some(({ run }) => run.id === viewedRunId)) {
      pinnedRow = sortedRows.find(({ run }) => run.id === viewedRunId) ?? null;
    }
  }

  const openClearDialog = () => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    setClearError(false);
    clearedAllRef.current = false;
    dialog.showModal();
    // Start on the safe choice.
    cancelRef.current?.focus();
  };

  const closeClearDialog = () => {
    if (clearing) return;
    dialogRef.current?.close();
  };

  const handleDialogClose = () => {
    setClearError(false);
    const target = clearedAllRef.current ? headingRef.current : clearButtonRef.current;
    (target ?? headingRef.current)?.focus();
  };

  const clearRuns = async (target: ClearTarget) => {
    if (clearing) return;
    if ((target === "all" ? runs.length : bracketRuns.length) === 0) return;
    setClearing(target);
    setClearError(false);
    let deleted: number | null = null;
    try {
      // The server matches the bracket against every stored run, including
      // older ones this panel isn't showing, and reports how many it removed.
      deleted = await onClearHistory(
        target === "all" ? undefined : { categoryId: category, duration },
      );
    } catch {
      deleted = null;
    }
    setClearing(null);
    if (deleted === null) {
      setClearError(true);
      return;
    }
    clearedAllRef.current = target === "all" || bracketRuns.length >= runs.length;
    setStatus({ id: Date.now(), text: `Cleared ${roundsLabel(deleted)}.` });
    dialogRef.current?.close();
  };

  const renderRow = ({ run, rank }: RankedRun, index: number, pinned = false) => {
    const viewing = run.id === viewedRunId;
    const className = [
      "leaderboard-row",
      viewing ? "viewing-run" : "",
      pinned ? "leaderboard-pinned-row" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <tr
        className={className}
        key={run.id}
        style={cssVars({ "--row-index": Math.min(index, MAX_STAGGER_ROWS) })}
      >
        <td data-label="Rank" className={rank === 1 ? "leaderboard-rank top" : "leaderboard-rank"}>
          #{rank}
        </td>
        <td data-label="Score" className="leaderboard-score">
          <strong>{run.correctCount}</strong>
        </td>
        <td data-label="Accuracy">{formatPercent(run.accuracy)}</td>
        <td data-label="Attempted">{run.attemptedCount}</td>
        <td data-label="Completed" className="leaderboard-date">
          {formatRunDate(run.endedAt)}
        </td>
        <td className="row-action">
          <button
            aria-current={viewing ? "true" : undefined}
            onClick={() => onViewRun(run)}
            type="button"
          >
            {viewing ? "Viewing" : "View log"}
          </button>
        </td>
      </tr>
    );
  };

  return (
    <section
      className="setup-card leaderboard-card"
      aria-labelledby="leaderboard-title"
      style={cssVars({ "--bracket-color": selectedCategory.color })}
    >
      <div className="section-heading leaderboard-heading">
        <div>
          <p className="section-kicker">Personal bests</p>
          <h2 id="leaderboard-title" ref={headingRef} tabIndex={-1}>
            Your leaderboard
          </h2>
        </div>
        <div className="leaderboard-heading-side">
          <span className="selection-count">Saved on this device</span>
          {runs.length > 0 ? (
            <button
              aria-haspopup="dialog"
              className="leaderboard-clear"
              onClick={openClearDialog}
              ref={clearButtonRef}
              type="button"
            >
              <TrashIcon />
              Clear history
            </button>
          ) : null}
        </div>
      </div>

      <p className="leaderboard-status" role="status">
        {status ? (
          <span className="leaderboard-status-text" key={status.id}>
            {status.text}
          </span>
        ) : null}
      </p>

      <div
        className="leaderboard-categories"
        role="group"
        aria-label="Leaderboard category"
      >
        {categoryOptions.map((option) => {
          const selected = option.id === category;
          const count = categoryCounts.get(option.id) ?? 0;
          return (
            <button
              aria-pressed={selected}
              className={
                selected ? "leaderboard-category active" : "leaderboard-category"
              }
              key={option.id}
              onClick={() => onCategoryChange(option.id)}
              style={cssVars({ "--chip-color": option.color })}
              title={option.description}
              type="button"
            >
              <span className="leaderboard-category-dot" aria-hidden="true" />
              <span className="leaderboard-category-label">{chipLabel(option)}</span>
              <span className="leaderboard-category-count" aria-hidden="true">
                {count}
              </span>
              <span className="visually-hidden">
                , {count} {durationAdjective(duration)} {count === 1 ? "round" : "rounds"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="leaderboard-tabs" role="group" aria-label="Leaderboard duration">
        {DURATION_OPTIONS.map((option) => (
          <button
            aria-pressed={duration === option}
            className={duration === option ? "leaderboard-tab active" : "leaderboard-tab"}
            key={option}
            onClick={() => onDurationChange(option)}
            type="button"
          >
            {compactDurationLabel(option)}
          </button>
        ))}
      </div>

      {historyNotice ? (
        <p className="history-notice" role="status">
          {historyNotice}
        </p>
      ) : null}

      {rankedRuns.length === 0 ? (
        <div className="empty-state leaderboard-empty" key={bracketKey}>
          <span className="leaderboard-empty-dot" aria-hidden="true" />
          <p>No {bracketLabel} rounds yet.</p>
          <span>
            {selectedCategory.description}. Finish a round to add your first score.
          </span>
        </div>
      ) : (
        <>
          {/* Keyed so hover state, size tracking and the draw-in restart per bracket. */}
          <ScoreTrend
            key={bracketKey}
            bracketLabel={`${selectedCategory.label} ${durationAdjective(duration)}`}
            color={selectedCategory.color}
            formatDate={formatShortDate}
            runs={rankedRuns}
          />

          <div className="table-wrap leaderboard-table-wrap">
            <table className="leaderboard-table" id={tableId}>
              <caption className="visually-hidden">{bracketLabel} rounds</caption>
              <thead>
                <tr>
                  {COLUMNS.map((column, index) => (
                    <th
                      aria-sort={field === index ? direction : undefined}
                      key={column.label}
                      scope="col"
                    >
                      <button
                        aria-label={`Sort by ${column.label}, ${
                          field === index && direction === "ascending"
                            ? "descending"
                            : "ascending"
                        }`}
                        className="table-sort-button"
                        onClick={() => sortBy(index)}
                        type="button"
                      >
                        {column.label}
                        {field === index ? <SortArrow direction={direction} /> : null}
                      </button>
                    </th>
                  ))}
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              {/* Keyed on the bracket so rows replay their entrance when filters change. */}
              <tbody key={bracketKey}>
                {visibleRows.map((row, index) => renderRow(row, index))}
                {pinnedRow ? renderRow(pinnedRow, visibleRows.length, true) : null}
              </tbody>
            </table>
          </div>

          {canCollapse ? (
            <button
              aria-controls={tableId}
              aria-expanded={expanded}
              className="leaderboard-toggle"
              onClick={() => setExpandedFor(expanded ? null : bracketKey)}
              type="button"
            >
              {expanded ? `Show top ${COLLAPSED_ROWS}` : `Show all ${sortedRows.length} rounds`}
              <svg
                aria-hidden="true"
                className="leaderboard-toggle-icon"
                fill="none"
                height="12"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.5"
                viewBox="0 0 12 12"
                width="12"
              >
                <path d={expanded ? "M2.5 7.5 6 4l3.5 3.5" : "M2.5 4.5 6 8l3.5-3.5"} />
              </svg>
            </button>
          ) : null}
        </>
      )}

      <dialog
        aria-describedby={dialogDescriptionId}
        aria-labelledby={dialogTitleId}
        className="clear-dialog"
        onCancel={(event) => {
          // Esc closes the dialog, but not while a delete is in flight.
          if (clearing) event.preventDefault();
        }}
        onClose={handleDialogClose}
        ref={dialogRef}
      >
        <div className="clear-dialog-body">
          <span className="clear-dialog-icon" aria-hidden="true">
            <TrashIcon />
          </span>
          <h2 className="clear-dialog-title" id={dialogTitleId}>
            Clear saved rounds?
          </h2>
          <p className="clear-dialog-text" id={dialogDescriptionId}>
            This permanently deletes them from this device. It can&rsquo;t be undone.
          </p>

          <div className="clear-dialog-choices">
            <button
              className="clear-dialog-danger"
              disabled={clearing !== null || bracketRuns.length === 0}
              onClick={() => void clearRuns("bracket")}
              style={cssVars({ "--chip-color": selectedCategory.color })}
              type="button"
            >
              <span className="leaderboard-category-dot" aria-hidden="true" />
              Clear all {bracketLabel} rounds
            </button>
            <button
              className="clear-dialog-danger strong"
              disabled={clearing !== null}
              onClick={() => void clearRuns("all")}
              type="button"
            >
              Clear everything
            </button>
          </div>

          <p className="clear-dialog-progress" role="status">
            {clearing ? "Clearing saved rounds…" : ""}
          </p>
          {clearError ? (
            <p className="clear-dialog-error" role="alert">
              Couldn&rsquo;t clear history. Try again.
            </p>
          ) : null}

          <div className="clear-dialog-footer">
            <button
              className="clear-dialog-cancel"
              disabled={clearing !== null}
              onClick={closeClearDialog}
              ref={cancelRef}
              type="button"
            >
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
