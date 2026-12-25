"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { EightyAttempt } from "../eighty/types";
import { formatPercent, formatResponseTime, formatRunDate, formatShortDate } from "../format";
import { COLLAPSED_ROWS, ShowAll, countOf, formatScore } from "./sprint-parts";
import type { EightyViewProps } from "./types";

type SortDirection = "ascending" | "descending";

interface Column {
  id: string;
  label: string;
  /** What the column sorts by; null sorts last either way. */
  value: (attempt: EightyAttempt) => number | null;
  text: (attempt: EightyAttempt) => string;
  /** Left out on phones; the review has it too. */
  optional?: boolean;
}

const COLUMNS: readonly Column[] = [
  {
    id: "date",
    label: "Date",
    value: (attempt) => Date.parse(attempt.endedAt) || 0,
    text: (attempt) => formatShortDate(attempt.endedAt),
  },
  {
    id: "score",
    label: "Score",
    value: (attempt) => attempt.score,
    text: (attempt) => formatScore(attempt.score),
  },
  {
    id: "correct",
    label: "Correct",
    value: (attempt) => attempt.correctCount,
    text: (attempt) => String(attempt.correctCount),
  },
  {
    id: "wrong",
    label: "Wrong",
    value: (attempt) => attempt.incorrectCount,
    text: (attempt) => String(attempt.incorrectCount),
  },
  {
    id: "skipped",
    label: "Skipped",
    value: (attempt) => attempt.skippedCount,
    text: (attempt) => String(attempt.skippedCount),
    optional: true,
  },
  {
    id: "accuracy",
    label: "Accuracy",
    value: (attempt) => (attempt.answeredCount > 0 ? attempt.accuracy : null),
    text: (attempt) => (attempt.answeredCount > 0 ? formatPercent(attempt.accuracy) : "—"),
  },
  {
    id: "time",
    label: "Avg time",
    value: (attempt) => attempt.averageResponseTimeMs,
    text: (attempt) => formatResponseTime(attempt.averageResponseTimeMs),
    optional: true,
  },
];

function cellClass(column: Column): string {
  const classes = [];
  if (column.id !== "date") classes.push("n");
  if (column.id === "score") classes.push("strong");
  if (column.optional) classes.push("optional");
  return classes.join(" ");
}

type HistoryTableProps = Pick<EightyViewProps, "attempts" | "onReviewAttempt">;

export function HistoryTable({ attempts, onReviewAttempt }: HistoryTableProps) {
  const [sort, setSort] = useState<{ id: string; direction: SortDirection }>({
    id: "date",
    direction: "descending",
  });
  const [expanded, setExpanded] = useState(false);

  // The skipped column only earns its place when something in view was skipped.
  const hasSkipped = attempts.some((attempt) => attempt.skippedCount > 0);
  const columns = COLUMNS.filter((column) => column.id !== "skipped" || hasSkipped);
  const sorted = columns.find((column) => column.id === sort.id) ?? columns[0];
  const direction = sorted.id === sort.id ? sort.direction : "descending";

  const rows = [...attempts].sort((a, b) => {
    const left = sorted.value(a);
    const right = sorted.value(b);
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return direction === "ascending" ? left - right : right - left;
  });
  const visible = expanded ? rows : rows.slice(0, COLLAPSED_ROWS);

  return (
    <>
      <div className="scroll">
        <table className="score-table history">
          <caption className="visually-hidden">Attempts in the selected range</caption>
          <thead>
            <tr>
              {columns.map((column) => {
                const active = column.id === sorted.id;
                // A new column starts with its largest (or newest) value first.
                const next = active && direction === "descending" ? "ascending" : "descending";
                return (
                  <th
                    aria-sort={active ? direction : undefined}
                    className={cellClass(column)}
                    key={column.id}
                    scope="col"
                  >
                    <button
                      className="sort"
                      onClick={() => setSort({ id: column.id, direction: next })}
                      type="button"
                    >
                      {column.label}
                    </button>
                  </th>
                );
              })}
              <th className="n" scope="col">
                <span className="visually-hidden">Review</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((attempt) => (
              <tr key={attempt.id}>
                {columns.map((column) => (
                  <td className={cellClass(column)} key={column.id}>
                    {column.text(attempt)}
                  </td>
                ))}
                <td className="n">
                  <button
                    aria-label={`Review the attempt from ${formatRunDate(attempt.endedAt)}`}
                    className="link"
                    onClick={() => onReviewAttempt(attempt)}
                    type="button"
                  >
                    Review
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowAll count={rows.length} expanded={expanded} onChange={setExpanded} />
    </>
  );
}

interface ClearAttemptsProps {
  /** Every saved attempt, not just those in view. */
  count: number;
  onClearAttempts: EightyViewProps["onClearAttempts"];
}

/** Asks once more, in place, before deleting everything. */
export function ClearAttempts({ count, onClearAttempts }: ClearAttemptsProps) {
  const questionId = useId();
  const openRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Start on the safe choice; hand focus back when the question goes away.
    if (confirming) cancelRef.current?.focus();
    else if (wasConfirming.current) openRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const cancel = () => {
    if (clearing) return;
    setFailed(false);
    setConfirming(false);
  };

  const cancelOnEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") cancel();
  };

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    setFailed(false);
    const deleted = await onClearAttempts().catch(() => null);
    setClearing(false);
    if (deleted === null) {
      setFailed(true);
      return;
    }
    // This whole view goes away with the attempts, so continue from the page heading.
    document.getElementById("dashboard-title")?.focus();
  };

  if (!confirming) {
    return (
      <div className="clear-attempts">
        <button className="link" onClick={() => setConfirming(true)} ref={openRef} type="button">
          Clear all attempts
        </button>
      </div>
    );
  }
  return (
    <div aria-labelledby={questionId} className="clear-attempts" role="group">
      <p id={questionId}>
        Delete {count === 1 ? "your saved attempt" : `all ${count} saved attempts`}? This can’t be
        undone.
      </p>
      <div className="acts">
        {/* aria-disabled keeps focus on the button while the delete runs. */}
        <button
          aria-disabled={clearing}
          className="btn hot"
          onClick={() => void clear()}
          onKeyDown={cancelOnEscape}
          type="button"
        >
          {clearing ? "Deleting…" : `Delete ${countOf(count, "attempt")}`}
        </button>
        <button
          aria-disabled={clearing}
          className="btn"
          onClick={cancel}
          onKeyDown={cancelOnEscape}
          ref={cancelRef}
          type="button"
        >
          Cancel
        </button>
      </div>
      {failed ? (
        <p className="bad" role="alert">
          Couldn’t delete your attempts. Try again.
        </p>
      ) : null}
    </div>
  );
}
