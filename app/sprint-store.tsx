"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getRunCategory, type CategoryId } from "./categories";
import { mergeRounds, sprintRoundFromRun } from "./dashboard/stats";
import type { SprintRound } from "./dashboard/types";
import type { GameRun } from "./game-domain";
import {
  clearRuns,
  loadMissedEntries,
  loadRun,
  loadRunsWithStatus,
  loadSprintRounds,
  normalizeRuns,
  saveRun,
  type ClearScope,
  type StorageLoadStatus,
} from "./game-storage";
import { mergeMissedEntries, missedEntriesFromRun, type MissedEntry } from "./missed-problems";
import { useNav } from "./nav";

type LoadStatus = "loading" | "ok" | "unavailable";

interface SprintStore {
  /** The leaderboard's capped selection of rounds, with their problem logs, newest first. */
  runs: readonly GameRun[];
  /** Every saved round without its log, newest first. */
  rounds: readonly SprintRound[];
  roundsStatus: LoadStatus;
  missedEntries: readonly MissedEntry[];
  missedStatus: LoadStatus;
  notice: string | null;
  /** The round open on the results screen, if any. */
  viewedRun: GameRun | null;
  /** The round just played this session. */
  latestRunId: string | null;
  viewRun: (run: GameRun | null) => void;
  /** Key of the category and length picked on the dashboard; null shows the last one played. */
  pickedBracket: string | null;
  pickBracket: (key: string) => void;
  /** A saved round with its log, loaded if needed; null on failure. */
  openRunById: (id: string) => Promise<GameRun | null>;
  /** Adds a finished round everywhere, opens its results and saves it. */
  finishRun: (run: GameRun) => void;
  /** Deletes on the server. Resolves to the number deleted, or null on failure. */
  clear: (scope?: ClearScope) => Promise<number | null>;
}

const SprintStoreContext = createContext<SprintStore | null>(null);

export function useSprintStore(): SprintStore {
  const store = useContext(SprintStoreContext);
  if (!store) throw new Error("useSprintStore needs a SprintStoreProvider above it.");
  return store;
}

/**
 * Opens a saved round's results. Resolves to false if it couldn't be loaded.
 * Leaving the screen or opening another round first cancels it, so a slow load
 * never pulls the player back.
 */
export function useOpenRound(): (id: string) => Promise<boolean> {
  const { navigate } = useNav();
  const { openRunById, viewRun } = useSprintStore();
  const latestRef = useRef<symbol | null>(null);

  useEffect(
    () => () => {
      latestRef.current = null;
    },
    [],
  );

  return async (id) => {
    const request = Symbol(id);
    latestRef.current = request;
    const run = await openRunById(id);
    if (latestRef.current !== request) return true;
    if (!run) return false;
    viewRun(run);
    navigate("sprint");
    return true;
  };
}

function getStorageNotice(status: StorageLoadStatus, rejectedCount: number): string | null {
  if (status === "unavailable") {
    return "Your scores are temporarily unavailable. New rounds will still work.";
  }
  if (status === "corrupt") {
    return "Saved rounds couldn’t be loaded. New rounds will still work.";
  }
  if (status === "recovered") {
    return `Your scores loaded, but ${rejectedCount} invalid ${rejectedCount === 1 ? "round was" : "rounds were"} skipped.`;
  }
  return null;
}

/** Whether a round is outside `scope`; without a scope everything is cleared. */
function survives(scope: ClearScope | undefined, categoryId: CategoryId, duration: number): boolean {
  return scope !== undefined && !(duration === scope.duration && categoryId === scope.categoryId);
}

/** Holds the saved sprint rounds, shared by the game and the dashboard. */
export function SprintStoreProvider({ children }: { children: ReactNode }) {
  const [runs, setRuns] = useState<GameRun[]>([]);
  const [rounds, setRounds] = useState<SprintRound[]>([]);
  const [roundsStatus, setRoundsStatus] = useState<LoadStatus>("loading");
  const [missedEntries, setMissedEntries] = useState<MissedEntry[]>([]);
  const [missedStatus, setMissedStatus] = useState<LoadStatus>("loading");
  const [notice, setNotice] = useState<string | null>(null);
  const [viewedRun, setViewedRun] = useState<GameRun | null>(null);
  const [latestRunId, setLatestRunId] = useState<string | null>(null);
  const [pickedBracket, setPickedBracket] = useState<string | null>(null);
  /** What has been cleared so far, so a slow first load can't restore it. */
  const clearedRef = useRef<(ClearScope | undefined)[]>([]);

  useEffect(() => {
    let cancelled = false;
    const kept = (categoryId: CategoryId, duration: number) =>
      clearedRef.current.every((scope) => survives(scope, categoryId, duration));

    // Merge rather than replace: a round may finish before these come back.
    void loadRunsWithStatus().then((loaded) => {
      if (cancelled) return;
      const added = loaded.runs.filter((run) => kept(getRunCategory(run).id, run.duration));
      setRuns((previous) => normalizeRuns([...previous, ...added]).runs);
      setNotice(getStorageNotice(loaded.status, loaded.rejectedCount));
    });
    void loadMissedEntries().then((loaded) => {
      if (cancelled) return;
      setMissedStatus(loaded ? "ok" : "unavailable");
      if (!loaded) return;
      const added = loaded.filter((entry) => kept(entry.runCategoryId, entry.duration));
      setMissedEntries((previous) => mergeMissedEntries(previous, added));
    });
    void loadSprintRounds().then((loaded) => {
      if (cancelled) return;
      setRoundsStatus(loaded ? "ok" : "unavailable");
      if (!loaded) return;
      const added = loaded.filter((round) => kept(round.categoryId, round.duration));
      setRounds((previous) => mergeRounds(previous, added));
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const finishRun = useCallback((run: GameRun) => {
    setRuns((previous) => normalizeRuns([run, ...previous]).runs);
    setRounds((previous) => mergeRounds([sprintRoundFromRun(run)], previous));
    setMissedEntries((previous) => mergeMissedEntries(previous, missedEntriesFromRun(run)));
    setLatestRunId(run.id);
    setViewedRun(run);
    setPickedBracket(null);
    setNotice(null);
    void saveRun(run).then((saved) => {
      if (!saved) setNotice("Your last round couldn’t be saved to your scores.");
    });
  }, []);

  const openRunById = useCallback(
    async (id: string) => runs.find((run) => run.id === id) ?? (await loadRun(id)),
    [runs],
  );

  const clear = useCallback(async (scope?: ClearScope) => {
    const deleted = await clearRuns(scope);
    if (deleted === null) return null;

    clearedRef.current.push(scope);
    const keptRun = (run: GameRun) => survives(scope, getRunCategory(run).id, run.duration);
    setRuns((previous) => previous.filter(keptRun));
    setRounds((previous) =>
      previous.filter((round) => survives(scope, round.categoryId, round.duration)),
    );
    setMissedEntries((previous) =>
      previous.filter((entry) => survives(scope, entry.runCategoryId, entry.duration)),
    );
    // A deleted round can't stay open on the results screen.
    setViewedRun((current) => (current && keptRun(current) ? current : null));
    setNotice(null);
    return deleted;
  }, []);

  const store = useMemo<SprintStore>(
    () => ({
      runs,
      rounds,
      roundsStatus,
      missedEntries,
      missedStatus,
      notice,
      viewedRun,
      latestRunId,
      viewRun: setViewedRun,
      pickedBracket,
      pickBracket: setPickedBracket,
      openRunById,
      finishRun,
      clear,
    }),
    [clear, finishRun, latestRunId, missedEntries, missedStatus, notice, openRunById, pickedBracket, rounds, roundsStatus, runs, viewedRun],
  );

  return <SprintStoreContext.Provider value={store}>{children}</SprintStoreContext.Provider>;
}
