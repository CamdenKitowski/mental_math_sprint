"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import DashboardScreen from "./dashboard/dashboard-screen";
import { normalizeAttempts } from "./eighty/domain";
import EightyMode from "./eighty/eighty-mode";
import { clearAttempts, loadAttempts, saveAttempt } from "./eighty/storage";
import type { EightyAttempt } from "./eighty/types";
import { FocusModeContext } from "./focus-mode";
import { NavContext, type RouteId } from "./nav";
import SceneCanvas from "./scene/scene-canvas";
import { installShellEffects } from "./shell-effects";
import { useSprintStore } from "./sprint-store";

const TABS: readonly { id: RouteId; label: string; hash: string }[] = [
  { id: "sprint", label: "Sprint", hash: "" },
  { id: "eighty", label: "80 in 8", hash: "#80-in-8" },
  { id: "missed", label: "Missed", hash: "#missed" },
  { id: "dashboard", label: "Dashboard", hash: "#dashboard" },
];

const LOAD_FAILED_NOTICE =
  "Saved attempts couldn’t be loaded. New attempts will still work.";
const SAVE_FAILED_NOTICE =
  "Your last attempt couldn’t be saved to your history.";

/** The selected tab lives in the URL hash, so reload and Back/Forward keep it. */
function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

function routeFromHash(hash: string): RouteId {
  // Scores had its own page before it joined the dashboard; old links still work.
  if (hash === "#scores") return "dashboard";
  return TABS.find((tab) => tab.hash !== "" && tab.hash === hash)?.id ?? "sprint";
}

function useHashRoute(): RouteId {
  return useSyncExternalStore(
    subscribeToHash,
    () => routeFromHash(window.location.hash),
    () => "sprint" as const,
  );
}

function goToRoute(id: RouteId): void {
  const tab = TABS.find((candidate) => candidate.id === id);
  if (!tab || routeFromHash(window.location.hash) === id) return;
  const { pathname, search } = window.location;
  window.history.pushState(null, "", `${pathname}${search}${tab.hash}`);
  // pushState doesn't fire hashchange, so tell the subscribers directly.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

interface AppShellProps {
  /** The sprint game and missed problems. Stays mounted, so its settings and round survive. */
  sprint: ReactNode;
}

/** The 3D scene, the top bar and whichever screen is open. */
export default function AppShell({ sprint }: AppShellProps) {
  const hashRoute = useHashRoute();
  const { viewRun } = useSprintStore();
  // The place running a timed round, if any. While set, it stays on screen and
  // the top bar is hidden.
  const [focusedRoute, setFocusedRoute] = useState<RouteId | null>(null);
  const [attempts, setAttempts] = useState<EightyAttempt[]>([]);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ok" | "unavailable">("loading");
  const [saveFailed, setSaveFailed] = useState(false);
  const [reviewAttempt, setReviewAttempt] = useState<EightyAttempt | null>(null);
  /** Changing it returns 80 in 8 to its start screen. */
  const [eightyVisit, setEightyVisit] = useState(0);

  const tabRefs = useRef<Partial<Record<RouteId, HTMLButtonElement | null>>>({});
  /** Set once attempts are cleared, so a slow first load can't restore them. */
  const clearedRef = useRef(false);

  const route = focusedRoute ?? hashRoute;
  const nav = useMemo(() => ({ route, navigate: goToRoute }), [route]);

  useEffect(() => installShellEffects(), []);

  useEffect(() => {
    let cancelled = false;
    void loadAttempts().then((loaded) => {
      if (cancelled) return;
      setLoadStatus(loaded.status);
      if (clearedRef.current) return;
      // Merge: an attempt may have finished before this load came back.
      setAttempts((previous) => normalizeAttempts([...previous, ...loaded.attempts]));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setFocusMode = useCallback((source: string, active: boolean) => {
    const tab = TABS.find((candidate) => candidate.id === source)?.id;
    if (!tab) return;
    setFocusedRoute((current) => {
      if (active) return tab;
      return current === tab ? null : current;
    });
  }, []);

  const handleAttemptFinished = useCallback((attempt: EightyAttempt) => {
    setAttempts((previous) => normalizeAttempts([attempt, ...previous]));
    setSaveFailed(false);
    void saveAttempt(attempt).then((saved) => {
      if (!saved) setSaveFailed(true);
    });
  }, []);

  const handleClearAttempts = useCallback(async () => {
    const deleted = await clearAttempts();
    if (deleted === null) return null;
    clearedRef.current = true;
    setAttempts([]);
    setReviewAttempt(null);
    setSaveFailed(false);
    return deleted;
  }, []);

  const handleReviewAttempt = useCallback((attempt: EightyAttempt) => {
    setReviewAttempt(attempt);
    goToRoute("eighty");
  }, []);

  /** Picking the page you are on returns it to its start: results close, the quiz resets. */
  const pickTab = (id: RouteId) => {
    if (id === route) {
      if (id === "sprint") viewRun(null);
      if (id === "eighty") {
        setReviewAttempt(null);
        setEightyVisit((visit) => visit + 1);
      }
    }
    goToRoute(id);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    else return;

    event.preventDefault();
    const next = TABS[nextIndex];
    goToRoute(next.id);
    tabRefs.current[next.id]?.focus();
  };

  let notice: string | null = null;
  if (saveFailed) notice = SAVE_FAILED_NOTICE;
  else if (loadStatus === "unavailable") notice = LOAD_FAILED_NOTICE;

  return (
    <NavContext.Provider value={nav}>
      <FocusModeContext.Provider value={setFocusMode}>
        <SceneCanvas />
        <div id="app">
          {focusedRoute ? null : (
            <header className="bar">
              <span className="brand">Arithmetic Sprint</span>
              <nav aria-label="Main">
                <div className="tabs" role="tablist">
                {TABS.map((tab, index) => {
                  const selected = tab.id === route;
                  return (
                    <button
                      aria-controls="view"
                      aria-selected={selected}
                      id={`tab-${tab.id}`}
                      key={tab.id}
                      onClick={() => pickTab(tab.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                      ref={(element) => {
                        tabRefs.current[tab.id] = element;
                      }}
                      role="tab"
                      tabIndex={selected ? 0 : -1}
                      type="button"
                    >
                      {tab.label}
                    </button>
                  );
                })}
                </div>
              </nav>
            </header>
          )}
          <div aria-labelledby={focusedRoute ? undefined : `tab-${route}`} id="view" role="tabpanel">
            {sprint}
            <EightyMode
              active={route === "eighty"}
              attempts={attempts}
              key={eightyVisit}
              loading={loadStatus === "loading"}
              notice={notice}
              onAttemptFinished={handleAttemptFinished}
              onOpenDashboard={() => goToRoute("dashboard")}
              onReviewClose={() => setReviewAttempt(null)}
              reviewAttempt={reviewAttempt}
            />
            {route === "dashboard" ? (
              <DashboardScreen
                attempts={attempts}
                attemptsStatus={loadStatus}
                onClearAttempts={handleClearAttempts}
                onReviewAttempt={handleReviewAttempt}
              />
            ) : null}
          </div>
        </div>
      </FocusModeContext.Provider>
    </NavContext.Provider>
  );
}
