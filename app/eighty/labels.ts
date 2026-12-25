import {
  EIGHTY_NUMBER_KINDS,
  EIGHTY_OPERATIONS,
  type EightyNumberKind,
  type EightyOperation,
  type EightySkillId,
} from "./types.ts";

export const OPERATION_LABELS: Readonly<Record<EightyOperation, string>> = {
  addition: "Addition",
  subtraction: "Subtraction",
  multiplication: "Multiplication",
  division: "Division",
};

/** U+2212 minus, U+00D7 times, U+00F7 divide: the symbols used in prompts. */
export const OPERATION_SYMBOLS: Readonly<Record<EightyOperation, string>> = {
  addition: "+",
  subtraction: "−",
  multiplication: "×",
  division: "÷",
};

export const KIND_LABELS: Readonly<Record<EightyNumberKind, string>> = {
  integer: "Integers",
  decimal: "Decimals",
  fraction: "Fractions",
};

const KIND_ADJECTIVES: Readonly<Record<EightyNumberKind, string>> = {
  integer: "Integer",
  decimal: "Decimal",
  fraction: "Fraction",
};

export function skillId(kind: EightyNumberKind, operation: EightyOperation): EightySkillId {
  return `${kind}-${operation}`;
}

/** All 12 skills: integers first, then decimals, then fractions; + − × ÷ within each. */
export const EIGHTY_SKILLS: readonly EightySkillId[] = EIGHTY_NUMBER_KINDS.flatMap((kind) =>
  EIGHTY_OPERATIONS.map((operation) => skillId(kind, operation)),
);

export function skillParts(skill: EightySkillId): {
  kind: EightyNumberKind;
  operation: EightyOperation;
} {
  const [kind, operation] = skill.split("-") as [EightyNumberKind, EightyOperation];
  return { kind, operation };
}

/** "Decimal multiplication", "Fraction addition". */
export function skillLabel(skill: EightySkillId): string {
  const { kind, operation } = skillParts(skill);
  return `${KIND_ADJECTIVES[kind]} ${OPERATION_LABELS[operation].toLowerCase()}`;
}
