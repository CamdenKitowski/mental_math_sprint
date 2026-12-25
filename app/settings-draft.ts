import {
  DEFAULT_GAME_SETTINGS,
  validateGameSettings,
  type DurationSeconds,
  type GameSettings,
  type Operation,
} from "./game-domain";

export type RangeGroup = "addition" | "multiplication";
export type RangeSide = "left" | "right";
export type RangeBound = "min" | "max";

/** Range inputs are kept as raw strings so partially typed values survive. */
export interface DraftRange {
  min: string;
  max: string;
}

export interface SettingsDraft {
  duration: DurationSeconds;
  operations: Operation[];
  ranges: Record<RangeGroup, Record<RangeSide, DraftRange>>;
  /** End the round on the first wrong answer. */
  suddenDeath: boolean;
}

export interface DraftValidation {
  settings: GameSettings | null;
  errors: string[];
}

export function settingsToDraft(settings: GameSettings): SettingsDraft {
  const rangeToDraft = (range: { min: number; max: number }): DraftRange => ({
    min: String(range.min),
    max: String(range.max),
  });

  return {
    duration: settings.duration,
    operations: [...settings.operations],
    ranges: {
      addition: {
        left: rangeToDraft(settings.ranges.addition.left),
        right: rangeToDraft(settings.ranges.addition.right),
      },
      multiplication: {
        left: rangeToDraft(settings.ranges.multiplication.left),
        right: rangeToDraft(settings.ranges.multiplication.right),
      },
    },
    suddenDeath: settings.suddenDeath ?? false,
  };
}

function parseDraftInteger(value: string): number | null {
  const normalized = value.trim();
  if (!/^[+-]?\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function usesRangeGroup(
  operations: readonly Operation[],
  group: RangeGroup,
): boolean {
  return group === "addition"
    ? operations.includes("addition") || operations.includes("subtraction")
    : operations.includes("multiplication") || operations.includes("division");
}

export function validateDraft(draft: SettingsDraft): DraftValidation {
  const usesAdditionRanges = usesRangeGroup(draft.operations, "addition");
  const usesMultiplicationRanges = usesRangeGroup(draft.operations, "multiplication");
  const parse = (group: RangeGroup, side: RangeSide) => ({
    min: parseDraftInteger(draft.ranges[group][side].min),
    max: parseDraftInteger(draft.ranges[group][side].max),
  });
  const values = {
    addition: { left: parse("addition", "left"), right: parse("addition", "right") },
    multiplication: {
      left: parse("multiplication", "left"),
      right: parse("multiplication", "right"),
    },
  };

  const activeValues = [
    ...(usesAdditionRanges
      ? [values.addition.left, values.addition.right]
      : []),
    ...(usesMultiplicationRanges
      ? [values.multiplication.left, values.multiplication.right]
      : []),
  ].flatMap((range) => [range.min, range.max]);

  if (activeValues.some((value) => value === null)) {
    return {
      settings: null,
      errors: ["Use whole numbers in every box."],
    };
  }

  const toRanges = (group: RangeGroup) => ({
    left: {
      min: values[group].left.min as number,
      max: values[group].left.max as number,
    },
    right: {
      min: values[group].right.min as number,
      max: values[group].right.max as number,
    },
  });

  const settings: GameSettings = {
    duration: draft.duration,
    operations: [...draft.operations],
    ranges: {
      addition: usesAdditionRanges
        ? toRanges("addition")
        : DEFAULT_GAME_SETTINGS.ranges.addition,
      multiplication: usesMultiplicationRanges
        ? toRanges("multiplication")
        : DEFAULT_GAME_SETTINGS.ranges.multiplication,
    },
    ...(draft.suddenDeath ? { suddenDeath: true } : {}),
  };
  const validation = validateGameSettings(settings);
  return {
    settings: validation.valid ? settings : null,
    errors: [...validation.errors],
  };
}

export function settingsMayProduceNegativeAnswer(settings: GameSettings): boolean {
  const addition = settings.ranges.addition;
  const multiplication = settings.ranges.multiplication;
  const multiplicationProducts = [
    multiplication.left.min * multiplication.right.min,
    multiplication.left.min * multiplication.right.max,
    multiplication.left.max * multiplication.right.min,
    multiplication.left.max * multiplication.right.max,
  ];

  return (
    (settings.operations.includes("addition") &&
      addition.left.min + addition.right.min < 0) ||
    (settings.operations.includes("subtraction") && addition.right.min < 0) ||
    (settings.operations.includes("multiplication") &&
      Math.min(...multiplicationProducts) < 0) ||
    (settings.operations.includes("division") && multiplication.right.min < 0)
  );
}
