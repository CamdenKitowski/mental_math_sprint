"use client";

import { useId, useRef, useState } from "react";
import type { ClearScope } from "../game-storage";
import { useSprintStore } from "../sprint-store";
import { Seg } from "../ui";
import { countOf } from "./sprint-parts";
import type { SprintBracket } from "./types";

type ClearTarget = "bracket" | "all";

/** Dialog return value after rounds were deleted. */
const CLEARED = "cleared";

/** The status line above the page says how many went. */
function focusPageTitle(): void {
  document.getElementById("dashboard-title")?.focus();
}

interface ClearRoundsProps {
  /** The category and length offered first. */
  bracket: SprintBracket;
  /** Deletes the rounds in `scope`, or all of them. Resolves to the number deleted, or null on failure. */
  onClearRounds: (scope?: ClearScope) => Promise<number | null>;
}

/** Deletes one kind of round, or every Sprint round. Ignores the range filter. */
export default function ClearRounds({ bracket, onClearRounds }: ClearRoundsProps) {
  const titleId = useId();
  const textId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<ClearTarget>("bracket");
  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);

  const { rounds } = useSprintStore();
  const { categoryId, duration, label } = bracket;
  const bracketCount = rounds.filter(
    (round) => round.categoryId === categoryId && round.duration === duration,
  ).length;
  const count = target === "all" ? rounds.length : bracketCount;

  const show = () => {
    if (dialogRef.current) dialogRef.current.returnValue = "";
    dialogRef.current?.showModal();
    // Start on the safe choice.
    keepRef.current?.focus();
  };

  const open = () => {
    setTarget("bracket");
    setFailed(false);
    show();
  };

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    setFailed(false);
    const deleted = await onClearRounds(
      target === "all" ? undefined : { categoryId, duration },
    ).catch(() => null);
    setClearing(false);
    if (deleted === null) {
      setFailed(true);
      // A second Escape closes a dialog whatever onCancel says.
      if (!dialogRef.current?.open) show();
      return;
    }
    dialogRef.current?.close(CLEARED);
    // With no rounds left this view is already gone, and its onClose with it.
    focusPageTitle();
  };

  return (
    <div className="clear">
      <button aria-haspopup="dialog" className="btn" onClick={open} ref={openerRef} type="button">
        Clear Sprint history
      </button>

      <dialog
        aria-describedby={textId}
        aria-labelledby={titleId}
        className="confirm-clear"
        onCancel={(event) => {
          if (clearing) event.preventDefault();
        }}
        onClose={(event) => {
          if (event.currentTarget.returnValue === CLEARED) focusPageTitle();
          else openerRef.current?.focus();
        }}
        ref={dialogRef}
      >
        <h2 id={titleId}>Clear {countOf(count, "round")}?</h2>
        <p id={textId}>
          {target === "all"
            ? "This deletes every saved Sprint round, in all categories and lengths,"
            : `This deletes every round in ${label},`}{" "}
          and the missed problems logged from them. It can’t be undone.
        </p>
        {rounds.length > bracketCount ? (
          <Seg
            legend="Rounds to clear"
            onChange={(next) => {
              if (!clearing) setTarget(next);
            }}
            options={[
              ["bracket", `${label} (${bracketCount})`],
              ["all", `All Sprint rounds (${rounds.length})`],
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
            Clear {countOf(count, "round")}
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
