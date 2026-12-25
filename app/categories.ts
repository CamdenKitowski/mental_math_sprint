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
 * A round's category is the kind of round it was, not its length.
 *
 * Settings that match a preset get that preset's id. Any other setup is grouped
 * by its operations alone as `custom:<operations>`, whatever its number ranges.
 * Plain `"custom"` is only used when settings are incomplete (e.g. while the
 * setup form is invalid).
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

function customLabel(operations: readonly Operation[]): string {
  const has = (operation: Operation) => operations.includes(operation);
  if (operations.length === 1) return OPERATION_LABELS[operations[0]];
  if (operations.length === 2 && has("addition") && has("subtraction")) return "Add & subtract";
  if (operations.length === 2 && has("multiplication") && has("division")) return "Multiply & divide";
  return `${operations.map((operation) => OPERATION_SYMBOLS[operation]).join(" ")} mix`;
}

function customCategory(operations: readonly Operation[]): RoundCategory {
  const ordered = OPERATIONS.filter((operation) => operations.includes(operation));
  if (ordered.length === 0) return GENERIC_CUSTOM;
  return {
    id: `custom:${ordered.join(",")}`,
    label: customLabel(ordered),
    description: GENERIC_CUSTOM.description,
    preset: null,
  };
}

const MISSED_PREFIX = "missed:";

/** Whether a category is for rounds that replay missed problems. */
export function isMissedCategory(id: CategoryId): boolean {
  return id.startsWith(MISSED_PREFIX);
}

/** The category for rounds that replay one section's misses, or all of them. */
function missedCategory(section: string): RoundCategory {
  const source = section === "all" ? null : getCategory(section as CategoryId);
  return {
    id: `missed:${source?.id ?? "all"}`,
    label: `Missed · ${source?.label ?? "All combined"}`,
    description: source?.description ?? "Missed problems from every section",
    preset: null,
  };
}

/**
 * Looks up any category id, including generated `custom:` and `missed:` ids.
 * Saved rounds can hold older custom ids that end in number ranges
 * (`custom:addition:addition=1_10,1_10`); those resolve to the current category.
 */
export function getCategory(id: CategoryId): RoundCategory {
  const known = CATEGORY_BY_ID.get(id);
  if (known) return known;
  if (isMissedCategory(id)) return missedCategory(id.slice(MISSED_PREFIX.length));

  const [prefix, operations = ""] = id.split(":");
  return prefix === "custom" ? customCategory(operations.split(",") as Operation[]) : GENERIC_CUSTOM;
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
    ) ?? customCategory(settings.operations)
  );
}

export function getRunCategory(run: GameRun): RoundCategory {
  return getCategoryForSettings(run.settings);
}
