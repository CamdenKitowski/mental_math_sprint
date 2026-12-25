// `.ts` extensions so Node's test runner can import this.
import { ROUND_CATEGORIES, getCategory, getRunCategory, type CategoryId } from "./categories.ts";
import { createDomainId, type DurationSeconds, type GameRun, type Problem } from "./game-domain.ts";

/** One wrong answer from a saved round. */
export interface MissedEntry {
  /** The answer log's id, unique per wrong answer. */
  id: string;
  problem: Problem;
  /** The wrong answer as typed. */
  givenAnswer: string;
  missedAtMs: number;
  /** The section this counts toward, even when missed again in a missed round. */
  categoryId: CategoryId;
  /** The round's own leaderboard bracket, so clearing it clears this too. */
  runCategoryId: CategoryId;
  duration: DurationSeconds;
}

/** A problem missed at least once, with repeats of the same prompt merged. */
export interface MissedProblem {
  problem: Problem;
  timesMissed: number;
  lastAnswer: string;
  lastMissedAtMs: number;
  /** Every section it was missed in, most recent first. */
  categoryIds: CategoryId[];
}

/** Which missed problems to show or play: one section, or all combined. */
export type MissedSection = CategoryId | "all";

export function missedEntriesFromRun(run: GameRun): MissedEntry[] {
  const runCategoryId = getRunCategory(run).id;
  return run.logs.flatMap((log) =>
    log.status === "incorrect"
      ? [
          {
            id: log.id,
            problem: log.problem,
            givenAnswer: log.rawAnswer?.trim() || String(log.userAnswer ?? "—"),
            missedAtMs: log.answeredAtMs ?? Date.parse(run.endedAt),
            categoryId: log.problem.section
              ? getCategory(log.problem.section as CategoryId).id
              : runCategoryId,
            runCategoryId,
            duration: run.duration,
          },
        ]
      : [],
  );
}

/** Adds entries, skipping any already present (runs can load more than once). */
export function mergeMissedEntries(
  current: readonly MissedEntry[],
  added: readonly MissedEntry[],
): MissedEntry[] {
  return [...new Map([...current, ...added].map((entry) => [entry.id, entry])).values()];
}

/** Distinct missed problems in a section, most recently missed first. */
export function listMissedProblems(
  entries: readonly MissedEntry[],
  section: MissedSection,
): MissedProblem[] {
  const byPrompt = new Map<string, MissedProblem>();
  const newestFirst = entries
    .filter((entry) => section === "all" || entry.categoryId === section)
    .sort((a, b) => b.missedAtMs - a.missedAtMs);

  for (const entry of newestFirst) {
    const existing = byPrompt.get(entry.problem.prompt);
    if (!existing) {
      byPrompt.set(entry.problem.prompt, {
        problem: entry.problem,
        timesMissed: 1,
        lastAnswer: entry.givenAnswer,
        lastMissedAtMs: entry.missedAtMs,
        categoryIds: [entry.categoryId],
      });
      continue;
    }
    existing.timesMissed += 1;
    if (!existing.categoryIds.includes(entry.categoryId)) {
      existing.categoryIds.push(entry.categoryId);
    }
  }
  return [...byPrompt.values()];
}

/** Sections that have missed problems: presets in their usual order, then custom. */
export function listMissedSections(entries: readonly MissedEntry[]): CategoryId[] {
  const present = new Set(entries.map((entry) => entry.categoryId));
  const presets = ROUND_CATEGORIES.map((category) => category.id).filter((id) => present.has(id));
  return [...presets, ...[...present].filter((id) => !presets.includes(id))];
}

/** The problems for a missed round, tagged so new misses stay in their section. */
export function missedRoundProblems(
  entries: readonly MissedEntry[],
  section: MissedSection,
): Problem[] {
  return listMissedProblems(entries, section).map(({ problem, categoryIds }) => ({
    ...problem,
    section: categoryIds[0],
  }));
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

/**
 * Deals problems for a timed round: all of them once in random order, then
 * reshuffled and dealt again for as long as the clock runs. Each deal gets a
 * new id because a problem can come up more than once in a round.
 */
export function createProblemDealer(
  problems: readonly Problem[],
  rng: () => number = Math.random,
): () => Problem {
  if (problems.length === 0) throw new RangeError("There are no missed problems to deal.");
  let deck: Problem[] = [];
  let previousPrompt: string | null = null;

  return () => {
    if (deck.length === 0) {
      deck = shuffle(problems, rng);
      // Don't open a new pass with the problem that closed the last one.
      if (deck.length > 1 && deck[0].prompt === previousPrompt) deck.push(deck.shift()!);
    }
    const problem = deck.shift()!;
    previousPrompt = problem.prompt;
    return { ...problem, id: createDomainId("problem", Date.now, rng) };
  };
}
