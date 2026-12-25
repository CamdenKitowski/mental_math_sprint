import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cloneDefaultSettings,
  createAnswerLog,
  finalizeGameRun,
  type GameRun,
  type Operation,
  type Problem,
} from "../app/game-domain.ts";
import { getCategory, getCategoryForSettings, getRunCategory } from "../app/categories.ts";
import { isGameRun, loadMissedEntries, saveRun } from "../app/game-storage.ts";
import { write } from "../app/local-db.ts";
import {
  createProblemDealer,
  listMissedProblems,
  listMissedSections,
  mergeMissedEntries,
  missedEntriesFromRun,
  missedRoundProblems,
} from "../app/missed-problems.ts";
import { removeBrowserDatabase, freshBrowserDatabaseEachTest } from "./browser-db.ts";

freshBrowserDatabaseEachTest();

function minus(id: string, left: number, right: number): Problem {
  return {
    id,
    operation: "subtraction",
    left,
    right,
    operator: "−",
    answer: left - right,
    prompt: `${left} − ${right}`,
  };
}

/** A round answering each [left, right, typed] in turn, plus an unanswered last problem. */
function makeRun(
  id: string,
  minute: number,
  answers: [number, number, string][],
  operations: Operation[] = ["subtraction"],
): GameRun {
  const startedAtMs = Date.UTC(2026, 0, 1) + minute * 60_000;
  return finalizeGameRun(
    { ...cloneDefaultSettings(), duration: 60, operations },
    answers.map(([left, right, typed], index) =>
      createAnswerLog(minus(`${id}-p${index}`, left, right), typed, {
        id: `${id}-a${index}`,
        problemStartedAtMs: startedAtMs,
        answeredAtMs: startedAtMs + index + 1,
      }),
    ),
    { id, startedAtMs, endedAtMs: startedAtMs + 60_000, finalProblem: minus(`${id}-last`, 9, 1) },
  );
}

const allOperations: Operation[] = ["addition", "subtraction", "multiplication", "division"];
const subtraction1 = makeRun("s1", 1, [[153, 96, "49"], [10, 4, "6"], [100, 29, "81"]]);
const subtraction2 = makeRun("s2", 2, [[153, 96, "47"]]);
const classic = makeRun("c1", 3, [[100, 29, "61"], [50, 8, "41"]], allOperations);
const entries = [subtraction1, subtraction2, classic].flatMap(missedEntriesFromRun);
const subtractionId = getRunCategory(subtraction1).id;

test("only wrong answers are logged, not correct or unanswered ones", () => {
  assert.deepEqual(
    missedEntriesFromRun(subtraction1).map((entry) => entry.problem.prompt),
    ["153 − 96", "100 − 29"],
  );
});

test("a section lists its own misses once each, newest first, with repeats counted", () => {
  const missed = listMissedProblems(entries, subtractionId);
  assert.deepEqual(
    missed.map(({ problem, timesMissed, lastAnswer }) => [problem.prompt, timesMissed, lastAnswer]),
    [
      ["153 − 96", 2, "47"],
      ["100 − 29", 1, "81"],
    ],
  );
});

test("all combined merges the same problem across sections", () => {
  const missed = listMissedProblems(entries, "all");
  assert.deepEqual(missed.map(({ problem }) => problem.prompt), ["50 − 8", "100 − 29", "153 − 96"]);
  assert.deepEqual(missed[1].categoryIds, ["classic", subtractionId]);
  assert.deepEqual(listMissedSections(entries), ["classic", subtractionId]);
});

test("merging the same entries twice doesn't double count", () => {
  assert.equal(mergeMissedEntries(entries, entries).length, entries.length);
});

test("a dealer deals every problem once per pass, with fresh ids and no back-to-back repeat", () => {
  const problems = missedRoundProblems(entries, "all");
  const next = createProblemDealer(problems);
  const dealt = Array.from({ length: problems.length * 20 }, next);

  for (let start = 0; start < dealt.length; start += problems.length) {
    const pass = dealt.slice(start, start + problems.length).map(({ prompt }) => prompt);
    assert.deepEqual(new Set(pass), new Set(problems.map(({ prompt }) => prompt)));
  }
  assert.equal(new Set(dealt.map(({ id }) => id)).size, dealt.length);
  assert.ok(dealt.every(({ prompt }, index) => index === 0 || prompt !== dealt[index - 1].prompt));
});

test("a single missed problem can be dealt repeatedly", () => {
  const next = createProblemDealer([minus("only", 9, 4)]);
  assert.deepEqual([next().prompt, next().prompt], ["9 − 4", "9 − 4"]);
  assert.throws(() => createProblemDealer([]), RangeError);
});

/** A missed-problems round that gets every dealt problem wrong. */
function makeMissedRun(section: "all" | typeof subtractionId): GameRun {
  const startedAtMs = Date.UTC(2026, 0, 2);
  const next = createProblemDealer(missedRoundProblems(entries, section));
  const problems = [next(), next()];
  return finalizeGameRun(
    { ...cloneDefaultSettings(), duration: 60, missed: section },
    problems.map((problem) =>
      createAnswerLog(problem, "-999", { problemStartedAtMs: startedAtMs, answeredAtMs: startedAtMs }),
    ),
    { startedAtMs, endedAtMs: startedAtMs + 60_000, finalProblem: next() },
  );
}

test("missed rounds are saved and ranked in their own category", () => {
  const run = JSON.parse(JSON.stringify(makeMissedRun(subtractionId)));
  assert.equal(isGameRun(run), true);

  const category = getRunCategory(run);
  assert.equal(category.id, `missed:${subtractionId}`);
  assert.equal(category.label, "Missed · Subtraction");
  assert.deepEqual(getCategory(category.id), category);

  const all = getCategoryForSettings({ ...cloneDefaultSettings(), missed: "all" });
  assert.equal(all.id, "missed:all");
  assert.deepEqual(getCategory(all.id), all);
});

test("sudden death rounds end on the miss and count in their usual category", () => {
  const settings = { ...cloneDefaultSettings(), duration: 60 as const, suddenDeath: true };
  const problem = minus("sudden-p", 10, 4);
  const answer = createAnswerLog(problem, "5", { problemStartedAtMs: 1_000, answeredAtMs: 4_000 });
  const run: GameRun = JSON.parse(
    JSON.stringify(
      finalizeGameRun(settings, [answer], { startedAtMs: 1_000, endedAtMs: 4_000, finalProblem: problem }),
    ),
  );
  assert.equal(isGameRun(run), true);
  assert.equal(run.elapsedMs, 3_000);
  // It ended on the miss, so there is no unanswered problem after it.
  assert.deepEqual(run.logs.map(({ status }) => status), ["incorrect"]);

  assert.equal(run.settings.suddenDeath, true);
  assert.equal(getRunCategory(run).id, "classic");

  const [entry] = missedEntriesFromRun(run);
  assert.equal(entry.categoryId, "classic");
  assert.equal(entry.runCategoryId, "classic");
});

test("missing a problem again counts toward its original section", () => {
  const again = missedEntriesFromRun(makeMissedRun("all"));
  assert.ok(again.every((entry) => entry.runCategoryId === "missed:all"));

  const merged = mergeMissedEntries(entries, again);
  assert.deepEqual(new Set(listMissedSections(merged)), new Set(["classic", subtractionId]));
  assert.equal(listMissedProblems(merged, "all").length, listMissedProblems(entries, "all").length);
  const total = (list: typeof entries) =>
    listMissedProblems(list, "all").reduce((sum, { timesMissed }) => sum + timesMissed, 0);
  assert.equal(total(merged), total(entries) + 2);
});

test("misses replayed under an older section id count toward the grouped section", () => {
  const run = makeMissedRun(subtractionId);
  const old = `${subtractionId}:addition=2_100,2_100`;
  const saved: GameRun = {
    ...run,
    settings: { ...run.settings, missed: old },
    logs: run.logs.map((log) => ({ ...log, problem: { ...log.problem, section: old } })),
  };
  const entry = missedEntriesFromRun(saved)[0];
  assert.equal(entry.categoryId, subtractionId);
  assert.equal(entry.runCategoryId, `missed:${subtractionId}`);
});

test("loading reads the misses out of every saved round, and reports failure as null", async () => {
  for (const run of [subtraction1, subtraction2, classic]) assert.equal(await saveRun(run), true);
  await write("runs", { ...classic, id: "tampered", score: 99 });

  const byId = (left: { id: string }, right: { id: string }) => left.id.localeCompare(right.id);
  assert.deepEqual((await loadMissedEntries())?.sort(byId), [...entries].sort(byId));

  removeBrowserDatabase();
  assert.equal(await loadMissedEntries(), null);
});
