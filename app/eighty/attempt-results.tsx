"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  formatPercent,
  formatResponseTime,
  formatRunDate,
  formatShortDate,
} from "../format";
import { assemble } from "../motion";
import { scene, type TileState } from "../scene/scene";
import Screen from "../screen";
import { CrossIcon, DashIcon, Seg, TickIcon } from "../ui";
import { EIGHTY_SKILLS, skillLabel } from "./labels";
import MathText from "./math-text";
import {
  EIGHTY_COMPETITIVE_SCORE,
  EIGHTY_PASS_SCORE,
  type AttemptResultsProps,
  type EightyAnswer,
  type EightyAnswerStatus,
  type EightyAttempt,
  type EightyScoring,
  type EightySkillId,
} from "./types";

type LogFilter = "all" | Exclude<EightyAnswerStatus, "correct">;

interface History {
  /** Highest-scoring attempt before this one, the newest if tied. */
  best: EightyAttempt | null;
  /** The attempt just before this one. */
  previous: EightyAttempt | null;
}

interface SkillRow {
  skill: EightySkillId;
  answered: number;
  correct: number;
  skipped: number;
  accuracy: number | null;
  averageResponseTimeMs: number | null;
}

interface ComparisonRow {
  label: string;
  score: number;
  note?: string;
}

const STATUS_MARKS: Readonly<Record<EightyAnswerStatus, ReactNode>> = {
  correct: (
    <span className="state good">
      <TickIcon />
      <span>Right</span>
    </span>
  ),
  incorrect: (
    <span className="state bad">
      <CrossIcon />
      <span>Wrong</span>
    </span>
  ),
  skipped: (
    <span className="state">
      <DashIcon />
      <span>Skipped</span>
    </span>
  ),
  unreached: (
    <span className="state">
      <DashIcon />
      <span>Not reached</span>
    </span>
  ),
};

const TILE_STATES: Readonly<Record<EightyAnswerStatus, TileState>> = {
  correct: 1,
  incorrect: 2,
  skipped: 0,
  unreached: 0,
};

function formatScore(score: number): string {
  return score < 0 ? `−${Math.abs(score)}` : String(score);
}

/** Longer scores are set smaller, so they stay clear of the 3D tiles. */
function scoreClass(score: string): string {
  if (score.length > 3) return "score-num longest";
  return score.length > 2 ? "score-num long" : "score-num";
}

/** Milliseconds as m:ss. */
function formatClock(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function endedAtMs(attempt: EightyAttempt): number {
  const parsed = Date.parse(attempt.endedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * The attempts to compare with. `attempts` may or may not contain the attempt
 * itself. Null when the history can't say whether this was the first.
 */
function findHistory(
  attempt: EightyAttempt,
  attempts: readonly EightyAttempt[],
  isLatest: boolean,
  notice: string | null,
): History | null {
  const others = attempts.filter((other) => other.id !== attempt.id);
  // The attempt just played is newer than everything saved, whatever the clocks say.
  const earlier = (
    isLatest ? others : others.filter((other) => endedAtMs(other) < endedAtMs(attempt))
  ).toSorted((a, b) => endedAtMs(b) - endedAtMs(a));

  if (earlier.length === 0) {
    // With a notice up, saved attempts may exist that couldn't be loaded.
    if (notice) return null;
    return isLatest || others.length > 0 ? { best: null, previous: null } : null;
  }
  return {
    best: earlier.reduce((best, other) => (other.score > best.score ? other : best)),
    previous: earlier[0],
  };
}

function bestMessage(score: number, best: EightyAttempt | null, isLatest: boolean): string {
  if (!best) return isLatest ? "Your first attempt." : "This was your first attempt.";
  const bestScore = formatScore(best.score);
  const difference = score - best.score;
  if (difference > 0) {
    return isLatest
      ? `New best, ${difference} above your previous best of ${bestScore}.`
      : `A new best at the time, ${difference} above ${bestScore}.`;
  }
  const reference = isLatest ? `your best of ${bestScore}` : `your best at the time, ${bestScore}`;
  return difference === 0 ? `Level with ${reference}.` : `${-difference} short of ${reference}.`;
}

function scoringText({ wrongPenalty, unansweredPenalty }: EightyScoring): string {
  const unanswered = unansweredPenalty ? `−${unansweredPenalty}` : "0";
  return `−${wrongPenalty} per wrong answer, ${unanswered} per unanswered`;
}

/** Scores under different penalties are not like for like, so say so. */
function scoringNote(attempt: EightyAttempt, other: EightyAttempt): string | undefined {
  const sameScoring =
    attempt.settings.wrongPenalty === other.settings.wrongPenalty &&
    attempt.settings.unansweredPenalty === other.settings.unansweredPenalty;
  return sameScoring ? undefined : `Scored at ${scoringText(other.settings)}`;
}

function comparisonRows(attempt: EightyAttempt, history: History | null): ComparisonRow[] {
  const rows: ComparisonRow[] = [];
  const { best = null, previous = null } = history ?? {};
  if (best && best !== previous) {
    rows.push({
      label: "Best before this",
      score: best.score,
      note: scoringNote(attempt, best),
    });
  }
  if (previous) {
    rows.push({
      label: best === previous ? "Previous attempt, also your best" : "Previous attempt",
      score: previous.score,
      note: scoringNote(attempt, previous),
    });
  }
  rows.push(
    { label: "Usual pass mark", score: EIGHTY_PASS_SCORE },
    { label: "Competitive", score: EIGHTY_COMPETITIVE_SCORE },
  );
  return rows;
}

function gapText(difference: number): string {
  if (difference === 0) return "Level";
  return difference > 0 ? `${difference} above` : `${-difference} below`;
}

/** Per-skill totals for the skills that came up, in EIGHTY_SKILLS order. */
function summarizeSkills(answers: readonly EightyAnswer[]): SkillRow[] {
  return EIGHTY_SKILLS.flatMap((skill) => {
    const seen = answers.filter(
      ({ question, status }) => question.skill === skill && status !== "unreached",
    );
    if (seen.length === 0) return [];
    const answered = seen.filter(({ status }) => status !== "skipped");
    const correct = answered.filter(({ status }) => status === "correct").length;
    const times = answered.flatMap(({ responseTimeMs }) => responseTimeMs ?? []);
    return [
      {
        skill,
        answered: answered.length,
        correct,
        skipped: seen.length - answered.length,
        accuracy: answered.length > 0 ? (correct / answered.length) * 100 : null,
        averageResponseTimeMs:
          times.length > 0 ? times.reduce((sum, time) => sum + time, 0) / times.length : null,
      },
    ];
  });
}

/** A dash that is read out as what it stands for. */
function Missing({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">{label}</span>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Sum({ attempt }: { attempt: EightyAttempt }) {
  const { wrongPenalty, unansweredPenalty = 0 } = attempt.settings;
  const unansweredCount = attempt.skippedCount + attempt.unreachedCount;
  return (
    <p className="score-sub sum">
      <span>{attempt.correctCount} correct</span>{" "}
      <span>
        − {attempt.incorrectCount} wrong × {wrongPenalty}
      </span>{" "}
      {unansweredPenalty > 0 && unansweredCount > 0 ? (
        <span>
          − {unansweredCount} unanswered × {unansweredPenalty}
        </span>
      ) : null}{" "}
      <span>= {formatScore(attempt.score)}</span>
    </p>
  );
}

function SkillSummary({ rows }: { rows: readonly SkillRow[] }) {
  return (
    <section className="slab" aria-labelledby="quiz-skills-title">
      <h2 id="quiz-skills-title">By skill</h2>
      {rows.length === 0 ? (
        <p className="empty">No questions answered.</p>
      ) : (
        <div className="scroll">
          <table aria-labelledby="quiz-skills-title" className="by-skill">
            <thead>
              <tr>
                <th scope="col">Skill</th>
                <th className="n" scope="col">
                  Correct
                </th>
                <th className="n" scope="col">
                  Accuracy
                </th>
                <th className="n" scope="col">
                  Avg time
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.skill}>
                  <th scope="row">
                    {skillLabel(row.skill)}
                    {row.skipped > 0 ? <span className="note">{row.skipped} skipped</span> : null}
                  </th>
                  <td className="n">
                    {row.correct} of {row.answered}
                  </td>
                  <td className="n">
                    {row.accuracy === null ? (
                      <Missing label="None answered" />
                    ) : (
                      <>
                        {formatPercent(row.accuracy)}
                        <span aria-hidden="true" className="meter">
                          <i style={{ width: `${row.accuracy}%` }} />
                        </span>
                      </>
                    )}
                  </td>
                  <td className="n">{formatResponseTime(row.averageResponseTimeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Comparison({ score, rows }: { score: number; rows: readonly ComparisonRow[] }) {
  return (
    <section className="slab" aria-labelledby="quiz-comparison-title">
      <h2 id="quiz-comparison-title">How it compares</h2>
      <table aria-labelledby="quiz-comparison-title">
        <thead>
          <tr>
            <th scope="col">Compared with</th>
            <th className="n" scope="col">
              Score
            </th>
            <th className="n" scope="col">
              This attempt
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">
                {row.label}
                {row.note ? <span className="note">{row.note}</span> : null}
              </th>
              <td className="n">{formatScore(row.score)}</td>
              <td className="n gap">{gapText(score - row.score)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">The pass and competitive marks are commonly reported, not official.</p>
    </section>
  );
}

function QuestionLog({ attempt }: { attempt: EightyAttempt }) {
  const [filter, setFilter] = useState<LogFilter>("all");
  const rows = attempt.answers.filter(({ status }) => filter === "all" || status === filter);

  const filters: (readonly [LogFilter, string])[] = [
    ["all", `All (${attempt.answers.length})`],
    ["incorrect", `Wrong (${attempt.incorrectCount})`],
  ];
  if (attempt.settings.allowSkip || attempt.skippedCount > 0) {
    filters.push(["skipped", `Skipped (${attempt.skippedCount})`]);
  }
  filters.push(["unreached", `Not reached (${attempt.unreachedCount})`]);

  return (
    <section className="slab" aria-labelledby="quiz-log-title">
      <div className="head">
        <h2 id="quiz-log-title">Question log</h2>
        <Seg legend="Show" onChange={setFilter} options={filters} value={filter} />
      </div>
      {rows.length === 0 ? (
        <p className="empty">None in this attempt.</p>
      ) : (
        <div className="scroll">
          <table aria-labelledby="quiz-log-title" className="quiz-log">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Question</th>
                <th className="n" scope="col">
                  You chose
                </th>
                <th className="n" scope="col">
                  Answer
                </th>
                <th className="n" scope="col">
                  Time
                </th>
                <th scope="col">
                  <span>Result</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ question, responseTimeMs, selectedIndex, status }) => (
                <tr key={question.id}>
                  <td>{question.index + 1}</td>
                  <td className="strong">
                    <MathText text={question.prompt} />
                  </td>
                  <td className={status === "incorrect" ? "n bad" : "n"}>
                    {selectedIndex === null ? (
                      <Missing label="No answer" />
                    ) : (
                      <MathText text={question.options[selectedIndex]} />
                    )}
                  </td>
                  <td className="n">
                    <MathText text={question.options[question.correctIndex]} />
                  </td>
                  <td className="n">{formatResponseTime(responseTimeMs)}</td>
                  <td>{STATUS_MARKS[status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** One finished quiz, just played or opened from the dashboard. */
export default function AttemptResults({
  attempt,
  attempts,
  isLatest,
  notice,
  onPlayAgain,
  onClose,
  onOpenDashboard,
}: AttemptResultsProps) {
  const scoreRef = useRef<HTMLDivElement>(null);
  const history = useMemo(
    () => findHistory(attempt, attempts, isLatest, notice),
    [attempt, attempts, isLatest, notice],
  );
  const skillRows = useMemo(() => summarizeSkills(attempt.answers), [attempt]);

  useLayoutEffect(() => {
    scene.tiles(attempt.answers.map(({ status }) => TILE_STATES[status]));
    if (scoreRef.current) assemble(scoreRef.current);
  }, [attempt]);

  const { allowSkip } = attempt.settings;
  const score = formatScore(attempt.score);

  return (
    <Screen name="quiz-results" title="80 in 8 results">
      <div className="result-top">
        <div>
          <h1 className="title" tabIndex={-1}>
            80 in 8, {formatShortDate(attempt.endedAt)}
          </h1>
          <div className="score">
            <div className={scoreClass(score)} ref={scoreRef}>
              {score}
            </div>
          </div>
          <p className="score-cap">net score</p>
          <Sum attempt={attempt} />
          {history ? (
            <p className="score-sub">{bestMessage(attempt.score, history.best, isLatest)}</p>
          ) : null}
          <div className="acts">
            <button className="btn hot" onClick={onPlayAgain} type="button">
              Play again
            </button>
            <button className="btn" onClick={onOpenDashboard} type="button">
              Dashboard
            </button>
            <button className="link" onClick={onClose} type="button">
              Back
            </button>
          </div>
          {notice ? (
            <p className="note" role="status">
              {notice}
            </p>
          ) : null}
        </div>
      </div>

      <div className="slab strip">
        <dl className="facts">
          <Fact label="Correct">{attempt.correctCount}</Fact>
          <Fact label="Wrong">{attempt.incorrectCount}</Fact>
          {allowSkip || attempt.skippedCount > 0 ? (
            <Fact label="Skipped">{attempt.skippedCount}</Fact>
          ) : null}
          <Fact label="Not reached">{attempt.unreachedCount}</Fact>
          <Fact label="Accuracy">
            {attempt.answeredCount > 0 ? (
              formatPercent(attempt.accuracy)
            ) : (
              <Missing label="None answered" />
            )}
          </Fact>
          <Fact label="Average time">{formatResponseTime(attempt.averageResponseTimeMs)}</Fact>
          <Fact label="Time used">{formatClock(attempt.elapsedMs)}</Fact>
        </dl>
        <p className="tilekey gl-only">
          Each tile above is one question, in rows of ten. Raised and pale is correct, blue is
          wrong, dark is {allowSkip ? "skipped or " : ""}not reached.
        </p>
        <p className="tilekey">
          Played {formatRunDate(attempt.endedAt)}.{allowSkip ? " Skipping was on." : ""}
          {attempt.settings.unansweredPenalty ? "" : " Unanswered questions cost nothing."}
        </p>
      </div>

      <div className="two">
        <div className="stack">
          <SkillSummary rows={skillRows} />
          <Comparison rows={comparisonRows(attempt, history)} score={attempt.score} />
        </div>
        <QuestionLog attempt={attempt} />
      </div>
    </Screen>
  );
}
