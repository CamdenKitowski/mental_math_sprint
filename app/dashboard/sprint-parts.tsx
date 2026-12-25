"use client";

import type { ReactNode } from "react";
import { OPERATION_LABELS, OPERATION_SYMBOLS } from "../game-domain";
import { formatPercent, formatResponseTime } from "../format";
import type { OperationTotals } from "./types";

/** Pieces the Everything and Sprint views share. */

export const COLLAPSED_ROWS = 10;

export function formatScore(score: number): string {
  return score < 0 ? `−${Math.abs(score)}` : String(score);
}

/** "45m" or "9h 12m". */
export function formatPracticeTime(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function countOf(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
}

/** A round where nothing was answered has no accuracy, rather than 0%. */
export function formatAccuracy({ answered, accuracy }: { answered: number; accuracy: number }): string {
  return answered > 0 ? formatPercent(accuracy) : "—";
}

type Kpi = readonly [label: string, value: string | number];

/** One huge number, then the rest in a row. */
export function Kpis({ lead, items }: { lead: Kpi; items: readonly Kpi[] }) {
  return (
    <dl className="kpis kpis-any">
      <div className="lead">
        <dt>{lead[0]}</dt>
        <dd>{lead[1]}</dd>
      </div>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The operation with the lowest accuracy, or null when there is nothing to compare. */
function leastAccurate(totals: readonly OperationTotals[]): OperationTotals | null {
  const [lowest, next] = totals
    .filter((total) => total.accuracy !== null)
    .sort((a, b) => a.accuracy! - b.accuracy!);
  return lowest && next && lowest.accuracy! < next.accuracy! ? lowest : null;
}

export function OperationList({ totals }: { totals: readonly OperationTotals[] }) {
  const weakest = leastAccurate(totals);
  return (
    <ul className="focus operations">
      {totals.map((total) => {
        const { operation, answered, correct, accuracy } = total;
        return (
          <li key={operation}>
            <b>
              <span aria-hidden="true" className="sg">
                {OPERATION_SYMBOLS[operation]}
              </span>
              {OPERATION_LABELS[operation]}
            </b>
            <strong>{accuracy === null ? "—" : formatPercent(accuracy)}</strong>
            {accuracy === null ? (
              <small>No answers yet</small>
            ) : (
              <>
                <small>
                  {correct.toLocaleString()} of {answered.toLocaleString()} correct
                  {total === weakest ? <span className="weakest">Least accurate</span> : null}
                </small>
                <small>{formatResponseTime(total.averageResponseTimeMs)} each</small>
              </>
            )}
            <span aria-hidden="true" className={total === weakest ? "meter low" : "meter"}>
              <i style={{ width: `${accuracy ?? 0}%` }} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

interface OpenButtonProps {
  /** Which round it opens, for screen readers. */
  what: string;
  onClick: () => void;
}

export function OpenButton({ what, onClick }: OpenButtonProps) {
  return (
    <button className="link" onClick={onClick} type="button">
      Open<span className="visually-hidden"> {what}</span>
    </button>
  );
}

interface ShowAllProps {
  /** Rows in the whole list. */
  count: number;
  expanded: boolean;
  onChange: (expanded: boolean) => void;
}

/** Nothing when the list is short enough to show whole. */
export function ShowAll({ count, expanded, onChange }: ShowAllProps) {
  if (count <= COLLAPSED_ROWS) return null;
  return (
    <button
      aria-expanded={expanded}
      className="btn show-all"
      onClick={() => onChange(!expanded)}
      type="button"
    >
      {expanded ? `Show first ${COLLAPSED_ROWS}` : `Show all ${count}`}
    </button>
  );
}

interface ScoreTableProps {
  caption: string;
  /** Column headings, without the one for the Open buttons. */
  head: ReactNode;
  children: ReactNode;
}

export function ScoreTable({ caption, head, children }: ScoreTableProps) {
  return (
    <div className="scroll">
      <table className="score-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head}
            <th className="n" scope="col">
              <span className="visually-hidden">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
