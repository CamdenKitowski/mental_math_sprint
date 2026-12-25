"use client";

import { useId, useState } from "react";
import { categoryDisplayLabels, getCategory } from "./categories";
import { formatShortDate, shortDuration } from "./format";
import { DURATION_OPTIONS } from "./game-domain";
import {
  listMissedProblems,
  listMissedSections,
  type MissedProblem,
  type MissedSection,
} from "./missed-problems";
import Screen from "./screen";
import type { MissedScreenProps } from "./screen-types";
import { useSprintStore } from "./sprint-store";
import { Seg } from "./ui";

/** Rows shown before "Show all" is used. */
const COLLAPSED_ROWS = 14;

const DURATION_CHOICES = DURATION_OPTIONS.map(
  (duration) => [duration, shortDuration(duration)] as const,
);

const EMPTY_TEXT = {
  loading: ["Loading your missed problems…", null],
  ok: [
    "No missed problems yet",
    "Problems you get wrong in a finished round are saved here to play again.",
  ],
  unavailable: ["Couldn’t load your missed problems", "Reload the page to try again."],
} as const;

/** Problems are stored with a hyphen for negative numbers; show a real minus sign. */
function withMinus(value: string | number): string {
  return String(value).replaceAll("-", "−");
}

/** Most missed first; ties keep the most recent on top. */
function byTimesMissed(problems: readonly MissedProblem[]): MissedProblem[] {
  return [...problems].sort((a, b) => b.timesMissed - a.timesMissed);
}

export default function MissedScreen({
  entries,
  section: selected,
  onSectionChange,
  duration,
  onDurationChange,
  onStart,
}: MissedScreenProps) {
  const { missedStatus } = useSprintStore();
  const tableId = useId();
  const [expandedFor, setExpandedFor] = useState<MissedSection | null>(null);

  const sectionIds = listMissedSections(entries);
  // A section vanishes when its rounds are cleared; fall back to everything.
  const section = selected !== "all" && !sectionIds.includes(selected) ? "all" : selected;
  const labels = categoryDisplayLabels(sectionIds.map(getCategory));
  const sectionChoices = (["all", ...sectionIds] as MissedSection[]).map(
    (id) =>
      [
        id,
        <>
          {id === "all" ? "All" : labels.get(id)}{" "}
          <small>{listMissedProblems(entries, id).length}</small>
        </>,
      ] as const,
  );

  const missed = byTimesMissed(listMissedProblems(entries, section));
  const expanded = expandedFor === section;
  const visible = expanded ? missed : missed.slice(0, COLLAPSED_ROWS);
  const showSections = section === "all";
  const [emptyTitle, emptyText] = EMPTY_TEXT[missedStatus];

  return (
    <Screen labelledBy="missed-title" name="missed" title="Missed problems">
      <div className="top miss-top">
        <h1 className="title" id="missed-title" tabIndex={-1}>
          Missed problems
        </h1>
        {missed.length > 0 ? (
          <Seg
            legend="Section"
            onChange={onSectionChange}
            options={sectionChoices}
            value={section}
          />
        ) : null}
      </div>

      <section className="slab">
        {missed.length === 0 ? (
          <>
            <h2>{emptyTitle}</h2>
            {emptyText ? <p>{emptyText}</p> : null}
          </>
        ) : (
          <>
            <div className="head">
              <div>
                <h2>{missed.length === 1 ? "1 problem" : `${missed.length} problems`}</h2>
                <p>
                  Most missed first.
                  {missedStatus === "unavailable" ? " Older ones couldn’t be loaded." : null}
                </p>
              </div>
              <div className="missbar">
                <Seg
                  legend="Round length"
                  onChange={onDurationChange}
                  options={DURATION_CHOICES}
                  value={duration}
                />
                <button
                  className="btn hot"
                  onClick={() => onStart(section, duration)}
                  type="button"
                >
                  Play missed
                </button>
              </div>
            </div>

            <div className="scroll">
              <table className={showSections ? "miss-table with-section" : "miss-table"} id={tableId}>
                <caption className="visually-hidden">Missed problems, most missed first</caption>
                <thead>
                  <tr>
                    <th scope="col">Problem</th>
                    {showSections ? <th scope="col">Section</th> : null}
                    <th className="n" scope="col">Answer</th>
                    <th className="n" scope="col">You last put</th>
                    <th className="n" scope="col">Times missed</th>
                    <th className="n" scope="col">Last missed</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.problem.prompt}>
                      <td className="strong">{withMinus(item.problem.prompt)}</td>
                      {showSections ? (
                        <td className="miss-section">
                          {item.categoryIds.map((id) => labels.get(id)).join(", ")}
                        </td>
                      ) : null}
                      <td className="n">{withMinus(item.problem.answer)}</td>
                      <td className="n bad">{withMinus(item.lastAnswer)}</td>
                      <td className="n">{item.timesMissed}</td>
                      <td className="n">
                        {formatShortDate(new Date(item.lastMissedAtMs).toISOString())}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {missed.length > COLLAPSED_ROWS ? (
              <button
                aria-controls={tableId}
                aria-expanded={expanded}
                className="btn miss-more"
                onClick={() => setExpandedFor(expanded ? null : section)}
                type="button"
              >
                {expanded ? "Show fewer" : `Show all ${missed.length}`}
              </button>
            ) : null}
          </>
        )}
      </section>
    </Screen>
  );
}
