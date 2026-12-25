/** Which quiz skills to work on, for the dashboard. */

import type { SkillStats } from "./types.ts";

/** A skill is only judged once it has this many answered questions. */
export const FOCUS_MIN_ANSWERS = 8;
const MAX_FOCUS_AREAS = 3;

export interface FocusResult {
  /** The least accurate judged skills, worst first; skills without a miss are left out. */
  readonly areas: readonly SkillStats[];
  /** Skills still short of FOCUS_MIN_ANSWERS. */
  readonly pendingSkills: number;
  /** Shown when there are no areas: why, and what would change that. */
  readonly note: string | null;
}

export function pickFocusAreas(skills: readonly SkillStats[]): FocusResult {
  const judged = skills.filter((skill) => skill.answered >= FOCUS_MIN_ANSWERS);
  const pendingSkills = skills.length - judged.length;
  const areas = judged
    .filter((skill) => skill.incorrect > 0)
    .sort(
      (a, b) =>
        (a.accuracy ?? 0) - (b.accuracy ?? 0) ||
        (b.averageResponseTimeMs ?? 0) - (a.averageResponseTimeMs ?? 0),
    )
    .slice(0, MAX_FOCUS_AREAS);

  let note: string | null = null;
  if (areas.length === 0) {
    if (judged.length > 0) {
      note = `No misses in any skill with ${FOCUS_MIN_ANSWERS} or more answers.`;
    } else {
      const most = Math.max(...skills.map((skill) => skill.answered));
      note = `Not enough answers yet. A skill is judged from ${FOCUS_MIN_ANSWERS} answers, and your most practiced one has ${most}.`;
    }
  }
  return { areas, pendingSkills, note };
}
