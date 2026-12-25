/**
 * Dashboard statistics for the "80 in 8" quiz. Pure: every function accepts
 * attempts in any order and leaves its input untouched. Result shapes and their
 * meanings are documented in types.ts.
 */

import { EIGHTY_SKILLS, KIND_LABELS, OPERATION_LABELS, skillLabel, skillParts } from "./labels.ts";
import {
  EIGHTY_NUMBER_KINDS,
  EIGHTY_OPERATIONS,
  EIGHTY_QUESTION_COUNT,
  type AttemptPoint,
  type EightyAnswer,
  type EightyAttempt,
  type EightyNumberKind,
  type EightyOperation,
  type EightyQuestion,
  type GroupStats,
  type MissedQuestion,
  type OverviewStats,
  type PaceBlock,
  type ResponseTimeBucket,
  type SkillStats,
} from "./types.ts";

const DEFAULT_RECENT_WINDOW = 5;
const DEFAULT_BLOCK_SIZE = 10;
const DEFAULT_MISS_LIMIT = 20;

/** Lower bounds of the response-time buckets; the last one is open-ended. */
const BUCKET_BOUNDS_MS = [0, 2000, 4000, 6000, 8000, 10000] as const;

function endedAtMs(attempt: EightyAttempt): number {
  const ms = Date.parse(attempt.endedAt);
  return Number.isNaN(ms) ? 0 : ms;
}

/** A sorted copy: oldest first by endedAt, ties broken by id. */
function oldestFirst(attempts: readonly EightyAttempt[]): EightyAttempt[] {
  return attempts
    .map((attempt) => ({ attempt, ms: endedAtMs(attempt) }))
    .sort((a, b) => a.ms - b.ms || (a.attempt.id < b.attempt.id ? -1 : a.attempt.id > b.attempt.id ? 1 : 0))
    .map((entry) => entry.attempt);
}

function isAnswered(answer: EightyAnswer): boolean {
  return answer.status === "correct" || answer.status === "incorrect";
}

/** The time of an answered question, or null when it is missing or not a real number. */
function answeredTimeMs(answer: EightyAnswer): number | null {
  const ms = answer.responseTimeMs;
  return isAnswered(answer) && typeof ms === "number" && Number.isFinite(ms) ? ms : null;
}

function mean(sum: number, count: number): number | null {
  return count > 0 ? sum / count : null;
}

function percent(part: number, whole: number): number | null {
  return whole > 0 ? (part / whole) * 100 : null;
}

function sum(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

export function attemptSeries(attempts: readonly EightyAttempt[]): AttemptPoint[] {
  return oldestFirst(attempts).map((attempt, index) => ({
    id: attempt.id,
    endedAt: attempt.endedAt,
    ordinal: index + 1,
    score: attempt.score,
    correctCount: attempt.correctCount,
    incorrectCount: attempt.incorrectCount,
    skippedCount: attempt.skippedCount,
    unreachedCount: attempt.unreachedCount,
    answeredCount: attempt.answeredCount,
    accuracy: attempt.accuracy,
    averageResponseTimeMs: attempt.averageResponseTimeMs,
    wrongPenalty: attempt.settings.wrongPenalty,
    unansweredPenalty: attempt.settings.unansweredPenalty ?? 0,
  }));
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function previousLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
}

function dayStreak(days: ReadonlySet<string>, now: Date): number {
  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // No attempt yet today: a streak that reached yesterday is still alive.
  if (!days.has(localDayKey(cursor))) cursor = previousLocalDay(cursor);

  let streak = 0;
  while (days.has(localDayKey(cursor))) {
    streak += 1;
    cursor = previousLocalDay(cursor);
  }
  return streak;
}

export function overviewStats(
  attempts: readonly EightyAttempt[],
  options: { recentWindow?: number; now?: Date } = {},
): OverviewStats {
  const { recentWindow = DEFAULT_RECENT_WINDOW, now = new Date() } = options;
  if (!Number.isInteger(recentWindow) || recentWindow < 1) {
    throw new RangeError(`recentWindow must be a positive integer, got ${recentWindow}`);
  }

  const ordered = oldestFirst(attempts);
  const scores = ordered.map((attempt) => attempt.score);
  const count = ordered.length;

  let bestScore: number | null = null;
  let bestAttemptId: string | null = null;
  let totalAnswered = 0;
  let totalCorrect = 0;
  let totalPracticeMs = 0;
  let timeSum = 0;
  let timeCount = 0;
  const days = new Set<string>();

  for (const attempt of ordered) {
    // Strictly greater, so the earliest attempt to reach the best score keeps it.
    if (bestScore === null || attempt.score > bestScore) {
      bestScore = attempt.score;
      bestAttemptId = attempt.id;
    }
    totalAnswered += attempt.answeredCount;
    totalCorrect += attempt.correctCount;
    totalPracticeMs += attempt.elapsedMs;

    for (const answer of attempt.answers) {
      const ms = answeredTimeMs(answer);
      if (ms !== null) {
        timeSum += ms;
        timeCount += 1;
      }
    }

    const ended = new Date(attempt.endedAt);
    if (!Number.isNaN(ended.getTime())) days.add(localDayKey(ended));
  }

  const recentStart = Math.max(0, count - recentWindow);
  const recent = scores.slice(recentStart);
  const previous = scores.slice(Math.max(0, recentStart - recentWindow), recentStart);

  return {
    attemptCount: count,
    bestScore,
    bestAttemptId,
    latestScore: count > 0 ? scores[count - 1] : null,
    averageScore: mean(sum(scores), count),
    recentAverageScore: mean(sum(recent), recent.length),
    previousAverageScore: mean(sum(previous), previous.length),
    recentWindow,
    accuracy: percent(totalCorrect, totalAnswered),
    averageAnswered: mean(totalAnswered, count),
    averageResponseTimeMs: mean(timeSum, timeCount),
    totalAnswered,
    totalCorrect,
    totalPracticeMs,
    practiceDays: days.size,
    currentDayStreak: dayStreak(days, now),
  };
}

interface Tally {
  correct: number;
  incorrect: number;
  skipped: number;
  timeSum: number;
  timeCount: number;
}

function emptyTally(): Tally {
  return { correct: 0, incorrect: 0, skipped: 0, timeSum: 0, timeCount: 0 };
}

/** Adds one answer to a tally. Unreached answers change nothing. */
function addAnswer(tally: Tally, answer: EightyAnswer): void {
  if (answer.status === "correct") tally.correct += 1;
  else if (answer.status === "incorrect") tally.incorrect += 1;
  else if (answer.status === "skipped") tally.skipped += 1;

  const ms = answeredTimeMs(answer);
  if (ms !== null) {
    tally.timeSum += ms;
    tally.timeCount += 1;
  }
}

function groupBreakdown<Key extends string>(
  attempts: readonly EightyAttempt[],
  keys: readonly Key[],
  keyOf: (question: EightyQuestion) => Key,
  labelOf: (key: Key) => string,
): GroupStats<Key>[] {
  const tallies = new Map<Key, Tally>();
  for (const key of keys) tallies.set(key, emptyTally());

  for (const attempt of attempts) {
    for (const answer of attempt.answers) {
      const tally = tallies.get(keyOf(answer.question));
      if (tally) addAnswer(tally, answer);
    }
  }

  return keys.map((key) => {
    const tally = tallies.get(key) ?? emptyTally();
    const answered = tally.correct + tally.incorrect;
    return {
      key,
      label: labelOf(key),
      seen: answered + tally.skipped,
      answered,
      correct: tally.correct,
      incorrect: tally.incorrect,
      skipped: tally.skipped,
      accuracy: percent(tally.correct, answered),
      averageResponseTimeMs: mean(tally.timeSum, tally.timeCount),
    };
  });
}

export function skillBreakdown(attempts: readonly EightyAttempt[]): SkillStats[] {
  return groupBreakdown(attempts, EIGHTY_SKILLS, (question) => question.skill, skillLabel).map(
    (group) => ({ ...group, ...skillParts(group.key) }),
  );
}

export function operationBreakdown(
  attempts: readonly EightyAttempt[],
): GroupStats<EightyOperation>[] {
  return groupBreakdown(
    attempts,
    EIGHTY_OPERATIONS,
    (question) => question.operation,
    (operation) => OPERATION_LABELS[operation],
  );
}

export function kindBreakdown(attempts: readonly EightyAttempt[]): GroupStats<EightyNumberKind>[] {
  return groupBreakdown(
    attempts,
    EIGHTY_NUMBER_KINDS,
    (question) => question.kind,
    (kind) => KIND_LABELS[kind],
  );
}

export function paceByBlock(
  attempts: readonly EightyAttempt[],
  blockSize: number = DEFAULT_BLOCK_SIZE,
): PaceBlock[] {
  if (!Number.isInteger(blockSize) || blockSize < 1) {
    throw new RangeError(`blockSize must be a positive integer, got ${blockSize}`);
  }

  const blockCount = Math.ceil(EIGHTY_QUESTION_COUNT / blockSize);
  const tallies = Array.from({ length: blockCount }, emptyTally);

  for (const attempt of attempts) {
    for (const answer of attempt.answers) {
      const tally = tallies[Math.floor(answer.question.index / blockSize)];
      if (tally) addAnswer(tally, answer);
    }
  }

  return tallies.map((tally, block) => {
    const startIndex = block * blockSize;
    const endIndex = Math.min(startIndex + blockSize, EIGHTY_QUESTION_COUNT) - 1;
    const answered = tally.correct + tally.incorrect;
    const asked = (endIndex - startIndex + 1) * attempts.length;
    return {
      label: `${startIndex + 1}–${endIndex + 1}`,
      startIndex,
      endIndex,
      answered,
      correct: tally.correct,
      accuracy: percent(tally.correct, answered),
      averageResponseTimeMs: mean(tally.timeSum, tally.timeCount),
      reachRate: asked > 0 ? (answered + tally.skipped) / asked : 0,
    };
  });
}

function bucketLabel(minMs: number, maxMs: number | null): string {
  if (maxMs === null) return `${minMs / 1000}s+`;
  if (minMs === 0) return `<${maxMs / 1000}s`;
  return `${minMs / 1000}–${maxMs / 1000}s`;
}

export function responseTimeDistribution(attempts: readonly EightyAttempt[]): ResponseTimeBucket[] {
  const counts = BUCKET_BOUNDS_MS.map(() => ({ correct: 0, incorrect: 0 }));

  for (const attempt of attempts) {
    for (const answer of attempt.answers) {
      const ms = answeredTimeMs(answer);
      if (ms === null) continue;

      let bucket = 0;
      while (bucket + 1 < BUCKET_BOUNDS_MS.length && ms >= BUCKET_BOUNDS_MS[bucket + 1]) bucket += 1;

      if (answer.status === "correct") counts[bucket].correct += 1;
      else counts[bucket].incorrect += 1;
    }
  }

  return BUCKET_BOUNDS_MS.map((minMs, bucket) => {
    const maxMs = bucket + 1 < BUCKET_BOUNDS_MS.length ? BUCKET_BOUNDS_MS[bucket + 1] : null;
    const { correct, incorrect } = counts[bucket];
    return {
      label: bucketLabel(minMs, maxMs),
      minMs,
      maxMs,
      count: correct + incorrect,
      correct,
      incorrect,
    };
  });
}

export function recentMisses(
  attempts: readonly EightyAttempt[],
  limit: number = DEFAULT_MISS_LIMIT,
): MissedQuestion[] {
  if (Number.isNaN(limit) || limit < 0) {
    throw new RangeError(`limit must be zero or more, got ${limit}`);
  }

  // Infinity is allowed and means "all of them".
  const max = Math.floor(limit);
  const misses: MissedQuestion[] = [];
  const newestFirst = oldestFirst(attempts).reverse();

  for (const attempt of newestFirst) {
    for (const answer of attempt.answers) {
      if (misses.length >= max) return misses;
      if (answer.status !== "incorrect") continue;

      const { question, selectedIndex } = answer;
      misses.push({
        attemptId: attempt.id,
        endedAt: attempt.endedAt,
        questionNumber: question.index + 1,
        prompt: question.prompt,
        skill: question.skill,
        correctAnswer: question.options[question.correctIndex] ?? "",
        chosenAnswer: selectedIndex === null ? "" : (question.options[selectedIndex] ?? ""),
        responseTimeMs: answer.responseTimeMs,
      });
    }
  }

  return misses;
}
