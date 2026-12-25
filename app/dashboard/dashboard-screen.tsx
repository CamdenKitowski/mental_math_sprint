"use client";

import { useMemo, useState } from "react";
import type { EightyAttempt } from "../eighty/types";
import { useNav } from "../nav";
import Screen from "../screen";
import { useOpenRound, useSprintStore } from "../sprint-store";
import { Seg } from "../ui";
import AllView from "./all-view";
import EightyView from "./eighty-view";
import SprintView from "./sprint-view";
import { overviewOf, scoreEntries } from "./stats";
import type { GameFilter } from "./types";

type RangeId = "10" | "30" | "all";

const GAMES: readonly (readonly [GameFilter, string])[] = [
  ["all", "Everything"],
  ["sprint", "Sprint"],
  ["eighty", "80 in 8"],
];

const RANGES: readonly (readonly [RangeId, string])[] = [
  ["10", "Last 10"],
  ["30", "Last 30"],
  ["all", "All"],
];

const EMPTY_TEXT: Readonly<Record<GameFilter, string>> = {
  all: "Finish a sprint round or an 80 in 8 quiz and your scores will show up here.",
  sprint: "Finish a sprint round and your scores will show up here.",
  eighty: "Finish an 80 in 8 quiz and this page tracks your score, accuracy and pace.",
};

interface DashboardScreenProps {
  /** Every saved quiz attempt, newest first. */
  attempts: readonly EightyAttempt[];
  attemptsStatus: "loading" | "ok" | "unavailable";
  onReviewAttempt: (attempt: EightyAttempt) => void;
  onClearAttempts: () => Promise<number | null>;
}

/** Scores from both games: together, or one at a time. */
export default function DashboardScreen({
  attempts,
  attemptsStatus,
  onReviewAttempt,
  onClearAttempts,
}: DashboardScreenProps) {
  const { navigate } = useNav();
  const { rounds, roundsStatus } = useSprintStore();
  const openSavedRound = useOpenRound();
  const [game, setGame] = useState<GameFilter>("all");
  const [range, setRange] = useState<RangeId>("all");
  const [openFailed, setOpenFailed] = useState(false);
  const [status, setStatus] = useState("");

  const shown = useMemo(() => {
    const entries = scoreEntries(
      game === "eighty" ? [] : rounds,
      game === "sprint" ? [] : attempts,
    );
    const ids = new Set(
      (range === "all" ? entries : entries.slice(0, Number(range))).map((entry) => entry.id),
    );
    return {
      total: entries.length,
      dayStreak: overviewOf(entries).dayStreak,
      rounds: rounds.filter((round) => ids.has(round.id)),
      attempts: attempts.filter((attempt) => ids.has(attempt.id)),
    };
  }, [attempts, game, range, rounds]);

  const feeds = [
    ...(game === "eighty" ? [] : [{ name: "Sprint", status: roundsStatus }]),
    ...(game === "sprint" ? [] : [{ name: "80 in 8", status: attemptsStatus }]),
  ];
  // Totals from one game alone would pass for both, so wait for every feed shown.
  const loading = feeds.some((feed) => feed.status === "loading");
  /** "Sprint", "80 in 8", "Sprint and 80 in 8" or "". */
  const missing = feeds
    .filter((feed) => feed.status === "unavailable")
    .map((feed) => feed.name)
    .join(" and ");

  const openRound = async (id: string) => {
    setOpenFailed(false);
    if (!(await openSavedRound(id))) setOpenFailed(true);
  };

  const clearAttempts = async () => {
    const deleted = await onClearAttempts();
    if (deleted !== null) {
      setStatus(`Deleted ${deleted} ${deleted === 1 ? "attempt" : "attempts"}.`);
    }
    return deleted;
  };

  let view;
  if (loading) {
    view = (
      <div className="slab">
        <h2>Loading your scores…</h2>
      </div>
    );
  } else if (shown.total === 0 && missing) {
    view = (
      <div className="slab">
        <h2>{missing} scores couldn’t be loaded</h2>
        <p className="empty">Your saved scores are temporarily unavailable.</p>
        <button className="btn hot" onClick={() => window.location.reload()} type="button">
          Try again
        </button>
      </div>
    );
  } else if (shown.total === 0) {
    view = (
      <div className="slab">
        <h2>No scores yet</h2>
        <p className="empty">{EMPTY_TEXT[game]}</p>
        <button
          className="btn hot"
          onClick={() => navigate(game === "eighty" ? "eighty" : "sprint")}
          type="button"
        >
          {game === "eighty" ? "Go to 80 in 8" : "Go to Sprint"}
        </button>
      </div>
    );
  } else if (game === "sprint") {
    view = (
      <SprintView
        dayStreak={shown.dayStreak}
        onOpenRound={(id) => void openRound(id)}
        rounds={shown.rounds}
      />
    );
  } else if (game === "eighty") {
    view = (
      <EightyView
        allAttempts={attempts}
        attempts={shown.attempts}
        onClearAttempts={clearAttempts}
        onReviewAttempt={onReviewAttempt}
      />
    );
  } else {
    view = (
      <AllView
        attempts={shown.attempts}
        dayStreak={shown.dayStreak}
        onOpenRound={(id) => void openRound(id)}
        onReviewAttempt={onReviewAttempt}
        rounds={shown.rounds}
      />
    );
  }

  return (
    <Screen labelledBy="dashboard-title" name="dashboard" title="Dashboard">
      <div className="top">
        <h1 className="title" id="dashboard-title" tabIndex={-1}>
          Dashboard
        </h1>
        <div className="filters">
          <Seg
            legend="Scores to show"
            onChange={(next) => {
              setGame(next);
              setStatus("");
              setOpenFailed(false);
            }}
            options={GAMES}
            value={game}
          />
          <Seg legend="Rounds to include" onChange={setRange} options={RANGES} value={range} />
        </div>
      </div>
      {/* Always present, so screen readers hear it change. */}
      <p className="dash-status" role="status">
        {status}
      </p>
      {missing && shown.total > 0 ? (
        <p className="empty" role="status">
          Saved {missing} scores couldn’t be loaded, so they are missing from this page.
        </p>
      ) : null}
      {openFailed ? (
        <p className="open-failed" role="alert">
          That round couldn’t be opened. Try again.
        </p>
      ) : null}
      {view}
    </Screen>
  );
}
