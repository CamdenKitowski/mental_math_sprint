"use client";

import { useMemo, useState } from "react";
import type { EightyAttempt } from "../eighty/types";
import type { ClearScope } from "../game-storage";
import { useNav } from "../nav";
import Screen from "../screen";
import { useOpenRound, useSprintStore } from "../sprint-store";
import { Seg } from "../ui";
import EightyView from "./eighty-view";
import { countOf } from "./sprint-parts";
import SprintView from "./sprint-view";
import { overviewOf, scoreEntries } from "./stats";
import type { GameFilter } from "./types";

type RangeId = "10" | "30" | "all";

const GAMES: readonly (readonly [GameFilter, string])[] = [
  ["sprint", "Sprint"],
  ["eighty", "80 in 8"],
];

const RANGES: readonly (readonly [RangeId, string])[] = [
  ["10", "Last 10"],
  ["30", "Last 30"],
  ["all", "All"],
];

const EMPTY_TEXT: Readonly<Record<GameFilter, string>> = {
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

/** Rankings and progress for one game at a time. */
export default function DashboardScreen({
  attempts,
  attemptsStatus,
  onReviewAttempt,
  onClearAttempts,
}: DashboardScreenProps) {
  const { navigate } = useNav();
  const { rounds, roundsStatus, notice, clear } = useSprintStore();
  const openSavedRound = useOpenRound();
  const [game, setGame] = useState<GameFilter>("sprint");
  const [range, setRange] = useState<RangeId>("all");
  const [openFailed, setOpenFailed] = useState(false);
  const [status, setStatus] = useState("");

  const shown = useMemo(() => {
    const entries = scoreEntries(
      game === "sprint" ? rounds : [],
      game === "eighty" ? attempts : [],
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

  const gameName = game === "sprint" ? "Sprint" : "80 in 8";
  const feedStatus = game === "sprint" ? roundsStatus : attemptsStatus;
  const loading = feedStatus === "loading";
  const missing = feedStatus === "unavailable";

  const openRound = async (id: string) => {
    setOpenFailed(false);
    if (!(await openSavedRound(id))) setOpenFailed(true);
  };

  const clearRounds = async (scope?: ClearScope) => {
    const deleted = await clear(scope);
    if (deleted !== null) setStatus(`Deleted ${countOf(deleted, "round")}.`);
    return deleted;
  };

  const clearAttempts = async () => {
    const deleted = await onClearAttempts();
    if (deleted !== null) setStatus(`Deleted ${countOf(deleted, "attempt")}.`);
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
        <h2>{gameName} scores couldn’t be loaded</h2>
        <p className="empty">Your browser didn’t open the scores saved on this device.</p>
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
        onClearRounds={clearRounds}
        onOpenRound={(id) => void openRound(id)}
        rounds={shown.rounds}
      />
    );
  } else {
    view = (
      <EightyView
        allAttempts={attempts}
        attempts={shown.attempts}
        onClearAttempts={clearAttempts}
        onReviewAttempt={onReviewAttempt}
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
      {/* A failed save, or rounds skipped while loading. A failed load is covered below. */}
      {notice && game === "sprint" && roundsStatus === "ok" ? (
        <p className="dash-status" role="status">
          {notice}
        </p>
      ) : null}
      {missing && shown.total > 0 ? (
        <p className="empty" role="status">
          Saved {gameName} scores couldn’t be loaded, so they are missing from this page.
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
