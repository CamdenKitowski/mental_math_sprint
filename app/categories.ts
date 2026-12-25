// `.ts` extension so Node's test runner (and game-storage.ts) can import this.
import {
  DEFAULT_GAME_SETTINGS,
  OPERATIONS,
  OPERATION_LABELS,
  OPERATION_SYMBOLS,
  type GameRun,
  type GameSettings,
  type NumberRange,
  type Operation,
} from "./game-domain.ts";

type RangeGroup = "addition" | "multiplication";

function usesRangeGroup(operations: readonly Operation[], group: RangeGroup): boolean {
  return group === "addition"
    ? operations.includes("addition") || operations.includes("subtraction")
    : operations.includes("multiplication") || operations.includes("division");
}

/**
 * A round's category is decided by its operations and number ranges (not its
 * length), so scores are only ever compared against the same kind of round.
 *
 * Settings that match a preset get that preset's id. Any other setup gets its
 * own `custom:<operations>:<ranges>` id (e.g. addition-only drills), so two
 * different custom setups are never ranked together. Plain `"custom"` is only
 * used when settings are incomplete (e.g. while the setup form is invalid).
 */
export type PresetCategoryId = "classic" | "times-tables" | "challenge";
export type CategoryId =
  | PresetCategoryId
  | "custom"
  | `custom:${string}`
  /** Rounds made of missed problems: `missed:all` or `missed:<category id>`. */
  | `missed:${string}`;

export interface RoundCategory {
  id: CategoryId;
  label: string;
  /** One-line summary of what the category practises, without the duration. */
  description: string;
  /** Settings applied by the setup screen's preset button; null for custom. */
  preset: GameSettings | null;
}

export const ROUND_CATEGORIES: readonly RoundCategory[] = [
  {
    id: "classic",
    label: "Classic",
    description: "All four operations",
    preset: DEFAULT_GAME_SETTINGS,
  },
  {
    id: "times-tables",
    label: "Times tables",
    description: "× and ÷ up to 12",
    preset: {
      duration: 60,
      operations: ["multiplication", "division"],
      ranges: {
        addition: DEFAULT_GAME_SETTINGS.ranges.addition,
        multiplication: { left: { min: 2, max: 12 }, right: { min: 2, max: 12 } },
      },
    },
  },
  {
    id: "challenge",
    label: "Challenge",
    description: "Bigger numbers, all four",
    preset: {
      duration: 120,
      operations: [...OPERATIONS],
      ranges: {
        addition: { left: { min: 10, max: 999 }, right: { min: 10, max: 999 } },
        multiplication: { left: { min: 2, max: 25 }, right: { min: 10, max: 100 } },
      },
    },
  },
  {
    id: "custom",
    label: "Custom",
    description: "Your own operations and ranges",
    preset: null,
  },
];

const CATEGORY_BY_ID = new Map(ROUND_CATEGORIES.map((category) => [category.id, category]));
const GENERIC_CUSTOM = CATEGORY_BY_ID.get("custom")!;

const RANGE_GROUPS: readonly RangeGroup[] = ["addition", "multiplication"];

function encodeRange(range: NumberRange): string {
  return `${range.min}_${range.max}`;
}

function decodeRange(text: string): NumberRange | null {
  const match = /^(-?\d+)_(-?\d+)$/.exec(text);
  return match ? { min: Number(match[1]), max: Number(match[2]) } : null;
}

function formatRange(range: NumberRange): string {
  return range.min === range.max ? `${range.min}` : `${range.min}–${range.max}`;
}

function customLabel(operations: readonly Operation[]): string {
  const has = (operation: Operation) => operations.includes(operation);
  if (operations.length === 1) return OPERATION_LABELS[operations[0]];
  if (operations.length === 2 && has("addition") && has("subtraction")) return "Add & subtract";
  if (operations.length === 2 && has("multiplication") && has("division")) return "Multiply & divide";
  return `${operations.map((operation) => OPERATION_SYMBOLS[operation]).join(" ")} mix`;
}

function customCategory(
  operations: readonly Operation[],
  ranges: Partial<Record<RangeGroup, { left: NumberRange; right: NumberRange }>>,
): RoundCategory {
  const ordered = OPERATIONS.filter((operation) => operations.includes(operation));
  const used = RANGE_GROUPS.filter((group) => usesRangeGroup(ordered, group) && ranges[group]);
  const id = `custom:${ordered.join(",")}:${used
    .map((group) => `${group}=${encodeRange(ranges[group]!.left)},${encodeRange(ranges[group]!.right)}`)
    .join(";")}` as const;
  const description = used
    .map((group) => {
      const { left, right } = ranges[group]!;
      return `${formatRange(left)} ${group === "addition" ? "+" : "×"} ${formatRange(right)}`;
    })
    .join(" · ");

  return {
    id,
    label: customLabel(ordered),
    description: description || GENERIC_CUSTOM.description,
    preset: null,
  };
}

const MISSED_PREFIX = "missed:";

/** The category for rounds that replay one section's misses, or all of them. */
function missedCategory(section: string): RoundCategory {
  const source = section === "all" ? null : getCategory(section as CategoryId);
  return {
    id: `missed:${section}`,
    label: `Missed · ${source?.label ?? "All combined"}`,
    description: source?.description ?? "Missed problems from every section",
    preset: null,
  };
}

/** Looks up any category id, including generated `custom:` and `missed:` ids. */
export function getCategory(id: CategoryId): RoundCategory {
  const known = CATEGORY_BY_ID.get(id);
  if (known) return known;
  if (id.startsWith(MISSED_PREFIX)) return missedCategory(id.slice(MISSED_PREFIX.length));

  const match = /^custom:([a-z,]+):(.*)$/.exec(id);
  if (!match) return GENERIC_CUSTOM;
  const operations = match[1]
    .split(",")
    .filter((operation): operation is Operation => OPERATIONS.includes(operation as Operation));
  const ranges: Partial<Record<RangeGroup, { left: NumberRange; right: NumberRange }>> = {};
  for (const part of match[2] ? match[2].split(";") : []) {
    const [group, pair = ""] = part.split("=");
    const [left, right] = pair.split(",").map(decodeRange);
    if ((group === "addition" || group === "multiplication") && left && right) {
      ranges[group] = { left, right };
    }
  }
  return operations.length > 0 ? customCategory(operations, ranges) : GENERIC_CUSTOM;
}

/**
 * Labels for showing several categories side by side. Two custom setups can
 * share a name (e.g. Addition 1–10 vs 2–100), so those also show their ranges.
 */
export function categoryDisplayLabels(
  categories: readonly RoundCategory[],
): Map<CategoryId, string> {
  return new Map(
    categories.map((category) => [
      category.id,
      categories.some((other) => other.id !== category.id && other.label === category.label)
        ? `${category.label} · ${category.description}`
        : category.label,
    ]),
  );
}

function sameRange(a: NumberRange, b: NumberRange): boolean {
  return a.min === b.min && a.max === b.max;
}

function sameOperations(a: readonly Operation[], b: readonly Operation[]): boolean {
  return a.length === b.length && b.every((operation) => a.includes(operation));
}

/** True when settings use the preset's operations and ranges (duration ignored). */
export function matchesCategoryPreset(
  settings: Pick<GameSettings, "operations" | "ranges">,
  preset: GameSettings,
): boolean {
  if (!sameOperations(settings.operations, preset.operations)) return false;
  return (["addition", "multiplication"] as RangeGroup[]).every(
    (group) =>
      !usesRangeGroup(preset.operations, group) ||
      (sameRange(settings.ranges[group].left, preset.ranges[group].left) &&
        sameRange(settings.ranges[group].right, preset.ranges[group].right)),
  );
}

export function getCategoryForSettings(
  settings: Pick<GameSettings, "operations" | "ranges" | "missed">,
): RoundCategory {
  if (settings.missed !== undefined) return missedCategory(settings.missed);
  return (
    ROUND_CATEGORIES.find(
      (category) => category.preset && matchesCategoryPreset(settings, category.preset),
    ) ?? customCategory(settings.operations, settings.ranges)
  );
}

export function getRunCategory(run: GameRun): RoundCategory {
  return getCategoryForSettings(run.settings);
}

/**
 * Categories to offer as leaderboard filters: every preset, then each custom
 * setup and missed-problems section with saved runs (most-played first). `include` keeps a selected
 * category listed even when it currently has no runs.
 */
export function listLeaderboardCategories(
  runs: readonly GameRun[],
  include?: CategoryId,
): RoundCategory[] {
  const presets = ROUND_CATEGORIES.filter((category) => category.preset);
  const customCounts = new Map<CategoryId, number>();
  for (const run of runs) {
    const category = getRunCategory(run);
    if (!category.preset) {
      customCounts.set(category.id, (customCounts.get(category.id) ?? 0) + 1);
    }
  }
  if (include && !presets.some((category) => category.id === include) && include !== "custom") {
    customCounts.set(include, customCounts.get(include) ?? 0);
  }
  const customs = [...customCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => getCategory(id));
  return [...presets, ...customs];
}
