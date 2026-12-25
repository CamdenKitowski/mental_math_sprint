"use client";

import Screen from "../screen";
import { Seg, Switch } from "../ui";
import { overviewStats } from "./stats";
import type { EightyAttempt, EightySettings } from "./types";

export interface IntroScreenProps {
  settings: EightySettings;
  onSettingsChange: (settings: EightySettings) => void;
  /** Every saved attempt, newest first. */
  attempts: readonly EightyAttempt[];
  loading: boolean;
  notice: string | null;
  onStart: () => void;
  onOpenDashboard: () => void;
}

const PENALTY_OPTIONS = [
  [1, "−1"],
  [2, "−2"],
] as const;

function formatScore(score: number | null): string {
  if (score === null) return "–";
  const rounded = Math.round(score);
  return rounded < 0 ? `−${-rounded}` : String(rounded);
}

export default function IntroScreen({
  settings,
  onSettingsChange,
  attempts,
  loading,
  notice,
  onStart,
  onOpenDashboard,
}: IntroScreenProps) {
  const { bestScore, averageScore, attemptCount } = overviewStats(attempts);
  // With nothing to show, a notice explains why, so it takes the record's place.
  const noticeInRecord = attemptCount === 0 && notice !== null;

  return (
    <Screen name="eighty" title="80 in 8">
      <div className="eighty">
        <h1 className="title" tabIndex={-1}>
          80 in 8
        </h1>
        <p className="lead">
          80 multiple-choice questions in 8 minutes. That is 6 seconds each. Once you answer, you
          can’t go back.
        </p>

        <div className="slab">
          <h2>Your record</h2>
          {attemptCount > 0 ? (
            <dl className="record">
              <div>
                <dt>Best score</dt>
                <dd>{formatScore(bestScore)}</dd>
              </div>
              <div>
                <dt>Average score</dt>
                <dd>{formatScore(averageScore)}</dd>
              </div>
              <div>
                <dt>Attempts</dt>
                <dd>{attemptCount}</dd>
              </div>
            </dl>
          ) : (
            <p className="empty" role={noticeInRecord ? "status" : undefined}>
              {notice ?? (loading ? "Loading attempts…" : "No attempts yet.")}
            </p>
          )}

          <div className="setrow">
            <span aria-hidden="true">Wrong answer costs</span>
            <Seg
              legend="Wrong answer costs"
              onChange={(wrongPenalty) => onSettingsChange({ ...settings, wrongPenalty })}
              options={PENALTY_OPTIONS}
              value={settings.wrongPenalty}
            />
          </div>
          <Switch
            checked={settings.allowSkip}
            note="Skipped and unreached questions cost 1 point each"
            onChange={(allowSkip) => onSettingsChange({ ...settings, allowSkip })}
            title="Allow skipping"
          />
          <button className="btn hot big start" onClick={onStart} type="button">
            Start
          </button>
        </div>

        {notice && !noticeInRecord ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        <button className="link" onClick={onOpenDashboard} type="button">
          See your dashboard
        </button>
      </div>
    </Screen>
  );
}
