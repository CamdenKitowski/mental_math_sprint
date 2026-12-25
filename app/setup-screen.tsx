"use client";

import { useId, useLayoutEffect, useRef, type FormEvent } from "react";
import { getCategory, getCategoryForSettings, ROUND_CATEGORIES } from "./categories";
import {
  DURATION_OPTIONS,
  OPERATIONS,
  OPERATION_LABELS,
  parseIntegerAnswer,
  validateRange,
  type Operation,
} from "./game-domain";
import { shortDuration } from "./format";
import { scene } from "./scene/scene";
import Screen from "./screen";
import type { SetupScreenProps } from "./screen-types";
import {
  settingsToDraft,
  usesRangeGroup,
  type RangeBound,
  type RangeGroup,
  type RangeSide,
  type SettingsDraft,
} from "./settings-draft";
import { FLAT_SIGNS, Seg, TickIcon } from "./ui";

const RANGE_GROUPS: readonly { group: RangeGroup; title: string }[] = [
  { group: "addition", title: "Add and subtract" },
  { group: "multiplication", title: "Multiply and divide" },
];

const SIDES: readonly { side: RangeSide; label: string }[] = [
  { side: "left", label: "First number" },
  { side: "right", label: "Second number" },
];

const LENGTHS = DURATION_OPTIONS.map((duration) => [duration, shortDuration(duration)] as const);

/** Categories that a preset button can apply (everything except custom). */
const PRESETS = ROUND_CATEGORIES.flatMap((category) =>
  category.preset ? [{ ...category, preset: category.preset }] : [],
);

function toggleOperation(current: SettingsDraft, operation: Operation): SettingsDraft {
  return {
    ...current,
    operations: OPERATIONS.filter(
      (item) => (item === operation) !== current.operations.includes(item),
    ),
  };
}

function updateRange(
  current: SettingsDraft,
  group: RangeGroup,
  side: RangeSide,
  bound: RangeBound,
  value: string,
): SettingsDraft {
  return {
    ...current,
    ranges: {
      ...current.ranges,
      [group]: {
        ...current.ranges[group],
        [side]: { ...current.ranges[group][side], [bound]: value },
      },
    },
  };
}

/** Which ends of one range need fixing. */
function rangeProblems(
  draft: SettingsDraft,
  group: RangeGroup,
  side: RangeSide,
): Record<RangeBound, boolean> {
  if (!usesRangeGroup(draft.operations, group)) return { min: false, max: false };
  const min = parseIntegerAnswer(draft.ranges[group][side].min);
  const max = parseIntegerAnswer(draft.ranges[group][side].max);
  if (min === null || max === null) return { min: min === null, max: max === null };

  const onlyDividesByZero =
    group === "multiplication" &&
    side === "left" &&
    draft.operations.includes("division") &&
    min === 0 &&
    max === 0;
  const bad = onlyDividesByZero || validateRange({ min, max }).length > 0;
  return { min: bad, max: bad };
}

/** Where an element sits on the page, ignoring any transform still playing. */
function pageSlot(element: HTMLElement) {
  let x = element.offsetWidth / 2;
  let y = element.offsetHeight / 2;
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, w: element.offsetWidth, h: element.offsetHeight };
}

interface SignsProps {
  operations: readonly Operation[];
  onToggle: (operation: Operation) => void;
}

/** The four operations. The 3D scene draws each sign in its `.space`. */
function Signs({ operations, onToggle }: SignsProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const spaces = [...group.querySelectorAll<HTMLElement>(".space")];
    const report = () =>
      scene.signs(OPERATIONS.map((op, index) => ({ op, slot: pageSlot(spaces[index]) })));
    report();

    // Resizing, fonts loading and the top bar coming back all resize one of these.
    const observer = new ResizeObserver(report);
    const app = group.closest("#app");
    if (app) observer.observe(app);
    spaces.forEach((space) => observer.observe(space));
    return () => {
      observer.disconnect();
      scene.signs(OPERATIONS.map((op) => ({ op, hover: false })));
    };
  }, []);

  useLayoutEffect(() => {
    scene.signs(OPERATIONS.map((op) => ({ op, on: operations.includes(op) })));
  }, [operations]);

  const setHover = (op: Operation, hover: boolean) => scene.signs([{ op, hover }]);

  return (
    <div aria-label="Choose your operations" className="signs" ref={ref} role="group">
      {OPERATIONS.map((operation) => (
        <button
          aria-pressed={operations.includes(operation)}
          className="sign"
          key={operation}
          onBlur={() => setHover(operation, false)}
          onClick={() => onToggle(operation)}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) setHover(operation, true);
          }}
          onPointerEnter={() => setHover(operation, true)}
          onPointerLeave={() => setHover(operation, false)}
          type="button"
        >
          <span className="space">
            <svg aria-hidden="true" viewBox="0 0 100 100">
              <path className="side" d={FLAT_SIGNS[operation]} transform="translate(7 7)" />
              <path className="face" d={FLAT_SIGNS[operation]} />
            </svg>
          </span>
          <span className="name">
            <span aria-hidden="true" className="tick">
              <TickIcon />
            </span>
            <strong>{OPERATION_LABELS[operation]}</strong>
          </span>
        </button>
      ))}
    </div>
  );
}

export default function SetupScreen({
  draft,
  onDraftChange,
  validation,
  historyNotice,
  onStart,
}: SetupScreenProps) {
  const errorsId = useId();
  const suddenDeathId = useId();
  const hasErrors = validation.errors.length > 0;
  // Invalid drafts can't be compared against presets, so they read as custom.
  const currentCategory = validation.settings
    ? getCategoryForSettings(validation.settings)
    : getCategory("custom");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (validation.settings) {
      onStart(validation.settings);
      return;
    }
    const form = event.currentTarget;
    const firstBad =
      form.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.querySelector<HTMLElement>(".sign");
    firstBad?.focus();
  };

  return (
    <Screen name="sprint">
      <h1 className="visually-hidden" tabIndex={-1}>Arithmetic Sprint</h1>
      <form noValidate onSubmit={handleSubmit}>
        <Signs
          onToggle={(operation) => onDraftChange((current) => toggleOperation(current, operation))}
          operations={draft.operations}
        />

        <div className="slab console">
          <div>
            <h2>Preset</h2>
            <div className="presets">
              {PRESETS.map((category) => (
                <button
                  aria-pressed={currentCategory.id === category.id}
                  className="preset"
                  key={category.id}
                  onClick={() =>
                    onDraftChange(({ suddenDeath }) => ({
                      ...settingsToDraft(category.preset),
                      suddenDeath,
                    }))
                  }
                  type="button"
                >
                  <b>{category.label}</b>
                  <span>{category.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <h2 className="visually-hidden">Number ranges</h2>
            {RANGE_GROUPS.map(({ group, title }) => (
              <fieldset
                className="range"
                disabled={!usesRangeGroup(draft.operations, group)}
                key={group}
              >
                <legend>{title}</legend>
                {SIDES.map(({ side, label }) => {
                  const problems = rangeProblems(draft, group, side);
                  const input = (bound: RangeBound) => (
                    <input
                      aria-describedby={problems[bound] ? errorsId : undefined}
                      aria-invalid={problems[bound]}
                      aria-label={`${title}, ${label.toLowerCase()}, ${bound}imum`}
                      autoComplete="off"
                      // Phone number pads have no minus sign.
                      inputMode="text"
                      onChange={(event) => {
                        const { value } = event.target;
                        onDraftChange((current) => updateRange(current, group, side, bound, value));
                      }}
                      type="text"
                      value={draft.ranges[group][side][bound]}
                    />
                  );
                  return (
                    <div className="range-row" key={side}>
                      <span className="lab">{label}</span>
                      <span className="pair">
                        {input("min")}
                        <span>to</span>
                        {input("max")}
                      </span>
                    </div>
                  );
                })}
              </fieldset>
            ))}
          </div>

          <div className="go">
            <h2>Round length</h2>
            <div className="round-options">
              <Seg
                legend="Pick a round length"
                onChange={(duration) => onDraftChange((current) => ({ ...current, duration }))}
                options={LENGTHS}
                value={draft.duration}
              />
              <label className="switch">
                <input
                  aria-describedby={suddenDeathId}
                  aria-labelledby={`${suddenDeathId}-name`}
                  checked={draft.suddenDeath}
                  onChange={(event) => {
                    const { checked } = event.target;
                    onDraftChange((current) => ({ ...current, suddenDeath: checked }));
                  }}
                  role="switch"
                  type="checkbox"
                />
                <span aria-hidden="true" className="track" />
                <span>
                  <b id={`${suddenDeathId}-name`}>Sudden death</b>
                  <span className="note" id={suddenDeathId}>One wrong answer ends the round</span>
                </span>
              </label>
            </div>
            {historyNotice ? <p className="note" role="status">{historyNotice}</p> : null}
            <div className="errors" id={errorsId} role="alert">
              {validation.errors.map((error) => <p key={error}>{error}</p>)}
            </div>
            <button
              aria-describedby={hasErrors ? errorsId : undefined}
              aria-disabled={hasErrors}
              className="btn hot big"
              type="submit"
            >
              Start
            </button>
          </div>
        </div>
      </form>
    </Screen>
  );
}
