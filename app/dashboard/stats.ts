/**
 * Statistics for the combined dashboard. Pure: every function accepts its input
 * in any order and leaves it untouched. Shapes are documented in types.ts.
 */
import { getCategory, getRunCategory, isMissedCategory } from "../categories.ts";
import type { EightyAttempt } from "../eighty/types.ts";
import { shortDuration } from "../format.ts";
import {
  OPERATIONS,
  compareLeaderboardRuns,
  isDurationSeconds,
  type GameRun,
  type Operation,
} from "../game-domain.ts";
import type {
  OperationTally,
  OperationTotals,
  Overview,
  ScoreEntry,
  SprintBracket,
  SprintCategory,
  SprintRound,
} from "./types.ts";

type Attempts = readonly EightyAttempt[];
type Rounds = readonly SprintRound[];

const EMPTY_TALLY: OperationTally = { answered: 0, correct: 0, responseTimeMs: 0 };

function newestFirst(
  a: { readonly endedAt: string; readonly id: string },
  b: { readonly endedAt: string; readonly id: string },
): number {
  return Date.parse(b.endedAt) - Date.parse(a.endedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function mean(total: number, count: number): number | null {
  return count > 0 ? total / count : null;
}

function percent(part: number, whole: number): number | null {
  return whole > 0 ? (part / whole) * 100 : null;
}

function addTallies(a: OperationTally, b: OperationTally): OperationTally {
  return {
    answered: a.answered + b.answered,
    correct: a.correct + b.correct,
    responseTimeMs: a.responseTimeMs + b.responseTimeMs,
  };
}

/** Drops the problem log and tallies it per operation. */
export function sprintRoundFromRun(run: GameRun): SprintRound {
  const operations: Partial<Record<Operation, OperationTally>> = {};
  for (const { problem, status, responseTimeMs } of run.logs) {
    if (status === "unanswered") continue;
    operations[problem.operation] = addTallies(operations[problem.operation] ?? EMPTY_TALLY, {
      answered: 1,
      correct: status === "correct" ? 1 : 0,
      responseTimeMs: responseTimeMs ?? 0,
    });
  }

  return {
    id: run.id,
    endedAt: run.endedAt,
    duration: run.duration,
    categoryId: getRunCategory(run).id,
    score: run.score,
    answered: run.attemptedCount,
    correct: run.correctCount,
    incorrect: run.incorrectCount,
    accuracy: run.accuracy,
    averageResponseTimeMs: run.averageResponseTimeMs,
    elapsedMs: run.elapsedMs,
    operations,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isCount(value: unknown): value is number {
  return isAmount(value) && Number.isSafeInteger(value);
}

function isTally(value: unknown): value is OperationTally {
  return (
    isRecord(value) &&
    isCount(value.answered) &&
    value.answered > 0 &&
    isCount(value.correct) &&
    value.correct <= value.answered &&
    isAmount(value.responseTimeMs)
  );
}

/** Accepts only well-formed rounds (used on the server response). */
export function isSprintRound(value: unknown): value is SprintRound {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.endedAt === "string" &&
    Number.isFinite(Date.parse(value.endedAt)) &&
    isDurationSeconds(value.duration) &&
    typeof value.categoryId === "string" &&
    value.categoryId !== "" &&
    isCount(value.score) &&
    isCount(value.answered) &&
    isCount(value.correct) &&
    isCount(value.incorrect) &&
    value.correct + value.incorrect === value.answered &&
    isAmount(value.accuracy) &&
    value.accuracy <= 100 &&
    (value.averageResponseTimeMs === null || isAmount(value.averageResponseTimeMs)) &&
    isAmount(value.elapsedMs) &&
    isRecord(value.operations) &&
    Object.entries(value.operations).every(
      ([operation, tally]) => OPERATIONS.includes(operation as Operation) && isTally(tally),
    )
  );
}

/** Unique by id, newest first. */
export function mergeRounds(...lists: Rounds[]): SprintRound[] {
  return [...new Map(lists.flat().map((round) => [round.id, round])).values()].sort(newestFirst);
}

/** Names a category and round length: "Classic, 2 min". */
function roundLabel({ categoryId, duration }: Pick<SprintRound, "categoryId" | "duration">): string {
  return `${getCategory(categoryId).label}, ${shortDuration(duration)}`;
}

/** Both games in one list, newest first. */
export function scoreEntries(rounds: Rounds, attempts: Attempts): ScoreEntry[] {
  return [
    ...rounds.map((round) => ({
      game: "sprint" as const,
      id: round.id,
      endedAt: round.endedAt,
      label: roundLabel(round),
      score: round.score,
      answered: round.answered,
      correct: round.correct,
      accuracy: round.accuracy,
      averageResponseTimeMs: round.averageResponseTimeMs,
      elapsedMs: round.elapsedMs,
    })),
    ...attempts.map((attempt) => ({
      game: "eighty" as const,
      id: attempt.id,
      endedAt: attempt.endedAt,
      label: "80 in 8",
      score: attempt.score,
      answered: attempt.answeredCount,
      correct: attempt.correctCount,
      accuracy: attempt.accuracy,
      averageResponseTimeMs: attempt.averageResponseTimeMs,
      elapsedMs: attempt.elapsedMs,
    })),
  ].sort(newestFirst);
}

/** Local calendar date as YYYY-MM-DD. */
function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Steps by calendar day, not by 24 hours, so clock changes can't skip or repeat one. */
function daysBefore(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);
}

function dayStreak(entries: readonly ScoreEntry[], now: Date): number {
  const played = new Set(entries.map((entry) => localDate(new Date(entry.endedAt))));
  // Nothing yet today: a streak that reached yesterday is still alive.
  const start = played.has(localDate(now)) ? 0 : 1;
  let streak = 0;
  while (played.has(localDate(daysBefore(now, start + streak)))) streak += 1;
  return streak;
}

export function overviewOf(entries: readonly ScoreEntry[], now: Date = new Date()): Overview {
  let answered = 0;
  let correct = 0;
  let practiceMs = 0;
  let timeMs = 0;
  let timed = 0;
  for (const entry of entries) {
    answered += entry.answered;
    correct += entry.correct;
    practiceMs += entry.elapsedMs;
    if (entry.averageResponseTimeMs !== null) {
      timeMs += entry.averageResponseTimeMs * entry.answered;
      timed += entry.answered;
    }
  }

  return {
    rounds: entries.length,
    answered,
    correct,
    accuracy: percent(correct, answered),
    averageResponseTimeMs: mean(timeMs, timed),
    practiceMs,
    dayStreak: dayStreak(entries, now),
  };
}

/** All four operations, pooled over every round. */
export function operationTotals(rounds: Rounds): OperationTotals[] {
  return OPERATIONS.map((operation) => {
    const total = rounds.reduce(
      (sum, round) => addTallies(sum, round.operations[operation] ?? EMPTY_TALLY),
      EMPTY_TALLY,
    );
    return {
      operation,
      answered: total.answered,
      correct: total.correct,
      accuracy: percent(total.correct, total.answered),
      averageResponseTimeMs: mean(total.responseTimeMs, total.answered),
    };
  });
}

/** Most-played first. */
export function sprintBrackets(rounds: Rounds): SprintBracket[] {
  const groups = new Map<string, SprintRound[]>();
  for (const round of [...rounds].sort(newestFirst).reverse()) {
    const key = `${round.categoryId}|${round.duration}`;
    const group = groups.get(key);
    if (group) group.push(round);
    else groups.set(key, [round]);
  }

  return [...groups]
    .map(([key, group]) => {
      const latest = group[group.length - 1];
      return {
        key,
        categoryId: latest.categoryId,
        duration: latest.duration,
        label: roundLabel(latest),
        rounds: group,
        best: group.reduce((best, round) => (compareLeaderboardRuns(round, best) < 0 ? round : best)),
        latest,
        averageScore: group.reduce((sum, round) => sum + round.score, 0) / group.length,
      };
    })
    .sort((a, b) => b.rounds.length - a.rounds.length || newestFirst(a.latest, b.latest));
}

/**
 * The brackets offered in Sprint scores. Rounds of missed problems are left
 * out: their problems change every time, so their scores don't compare.
 */
export function rankedBrackets(brackets: readonly SprintBracket[]): SprintBracket[] {
  return brackets.filter(({ categoryId }) => !isMissedCategory(categoryId));
}

/** Groups brackets, given most played first, by category. Most-played category first. */
export function sprintCategories(brackets: readonly SprintBracket[]): SprintCategory[] {
  const groups = new Map<SprintBracket["categoryId"], SprintBracket[]>();
  for (const bracket of brackets) {
    const group = groups.get(bracket.categoryId);
    if (group) group.push(bracket);
    else groups.set(bracket.categoryId, [bracket]);
  }

  return [...groups]
    .map(([id, group]) => ({
      id,
      label: getCategory(id).label,
      roundCount: group.reduce((sum, { rounds }) => sum + rounds.length, 0),
      brackets: group,
    }))
    .sort((a, b) => b.roundCount - a.roundCount);
}

/** The category's bracket of this length, or its most played one if it has none. */
export function bracketInCategory(
  { brackets }: SprintCategory,
  duration: SprintBracket["duration"],
): SprintBracket {
  return brackets.find((bracket) => bracket.duration === duration) ?? brackets[0];
}

/**
 * The bracket to show: the picked one, or the kind of round played last. A
 * picked one can be missing, because it has no rounds in a shorter range.
 */
export function bracketOnShow(
  brackets: readonly SprintBracket[],
  picked: string | null,
): SprintBracket | null {
  return (
    brackets.find(({ key }) => key === picked) ??
    [...brackets].sort((a, b) => newestFirst(a.latest, b.latest))[0] ??
    null
  );
}
