"use client";

import { useId, type CSSProperties, type FormEvent } from "react";
import { getCategory, getCategoryForSettings, ROUND_CATEGORIES } from "./categories";
import { durationAdjective } from "./format";
import {
  DURATION_OPTIONS,
  OPERATIONS,
  OPERATION_LABELS,
  OPERATION_SYMBOLS,
  type DurationSeconds,
  type Operation,
} from "./game-domain";
import type { SetupScreenProps } from "./screen-types";
import {
  settingsToDraft,
  usesRangeGroup,
  type RangeBound,
  type RangeGroup,
  type RangeSide,
  type SettingsDraft,
} from "./settings-draft";

interface Family {
  group: RangeGroup;
  title: string;
  operations: readonly [Operation, Operation];
  hint: string;
}

const FAMILIES: readonly Family[] = [
  {
    group: "addition",
    title: "Addition & Subtraction",
    operations: ["addition", "subtraction"],
    hint: "Subtraction is shown as (a + b) − a, with a from the first range.",
  },
  {
    group: "multiplication",
    title: "Multiplication & Division",
    operations: ["multiplication", "division"],
    hint: "Division is shown as (a × b) ÷ a, with a from the first range.",
  },
];

const SIDES: readonly { side: RangeSide; label: string; aria: string }[] = [
  { side: "left", label: "First number", aria: "first number" },
  { side: "right", label: "Second number", aria: "second number" },
];

/** Categories that a preset button can apply (everything except custom). */
const PRESET_CATEGORIES = ROUND_CATEGORIES.flatMap((category) =>
  category.preset ? [{ ...category, preset: category.preset }] : [],
);

/** Exposes a category color to CSS as `var(--cat)`. */
function categoryStyle(color: string): CSSProperties {
  return { "--cat": color } as CSSProperties;
}

function shortDuration(duration: DurationSeconds): string {
  return duration < 60 ? `${duration} sec` : `${duration / 60} min`;
}

function operationSummary(operations: readonly Operation[]): string {
  if (operations.length === 0) return "No operations selected";
  if (operations.length === OPERATIONS.length) return "All four operations";
  const parts: string[] = [];
  for (const family of FAMILIES) {
    const chosen = family.operations.filter((operation) => operations.includes(operation));
    if (chosen.length === 2) parts.push(family.title);
    else if (chosen.length === 1) parts.push(OPERATION_LABELS[chosen[0]]);
  }
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} & ${parts[parts.length - 1]}`;
}

function toggleOperation(current: SettingsDraft, operation: Operation): SettingsDraft {
  const selected = current.operations.includes(operation);
  return {
    ...current,
    operations: selected
      ? current.operations.filter((item) => item !== operation)
      : OPERATIONS.filter((item) => item === operation || current.operations.includes(item)),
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

export default function SetupScreen({
  draft,
  onDraftChange,
  validation,
  practiceMode,
  onPracticeModeChange,
  historyNotice,
  onStart,
  headingRef,
}: SetupScreenProps) {
  const idPrefix = useId();
  const hasErrors = validation.errors.length > 0;
  // Invalid drafts can't be compared against presets, so they read as custom.
  const currentCategory = validation.settings
    ? getCategoryForSettings(validation.settings)
    : getCategory("custom");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (validation.settings) onStart(validation.settings);
  };

  return (
    <section className="setup-card" aria-labelledby="page-title">
      <header className="setup-header">
        <p className="eyebrow">Focused practice</p>
        <h1 id="page-title" ref={headingRef} tabIndex={-1}>Arithmetic Sprint</h1>
        <p>
          Pick a preset or tune your own ranges, then solve as many problems as
          you can. You’ll review every answer after time runs out.
        </p>
      </header>

      <form className="setup-form" onSubmit={handleSubmit}>
        <div
          aria-labelledby={`${idPrefix}-presets`}
          className="setup-presets"
          role="group"
        >
          <p className="section-kicker setup-presets-label" id={`${idPrefix}-presets`}>
            Quick start
          </p>
          <div className="setup-preset-grid">
            {PRESET_CATEGORIES.map((category) => {
              const pressed = currentCategory.id === category.id;
              return (
                <button
                  aria-pressed={pressed}
                  className="setup-preset"
                  key={category.id}
                  onClick={() => onDraftChange(() => settingsToDraft(category.preset))}
                  style={categoryStyle(category.color)}
                  type="button"
                >
                  <span className="setup-preset-name">
                    <span className="setup-category-dot" aria-hidden="true" />
                    {category.label}
                  </span>
                  <span className="setup-preset-description">
                    {category.description} · {shortDuration(category.preset.duration)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <fieldset className="settings-fieldset">
          <legend className="visually-hidden">Round settings</legend>
          <div className="section-heading">
            <div>
              <p className="section-kicker">Step 01</p>
              <h2>Choose your operations</h2>
            </div>
            <span className="selection-count">{draft.operations.length} selected</span>
          </div>

          <div className="setup-family-grid">
            {FAMILIES.map((family) => {
              const active = usesRangeGroup(draft.operations, family.group);
              const titleId = `${idPrefix}-${family.group}-title`;
              const groupLabel = OPERATION_LABELS[family.operations[0]];
              return (
                <div
                  aria-labelledby={titleId}
                  className={`setup-family${active ? " is-active" : ""}`}
                  key={family.group}
                  role="group"
                >
                  <div className="setup-family-head">
                    <h3 id={titleId}>{family.title}</h3>
                    <span className="setup-family-symbols" aria-hidden="true">
                      {OPERATION_SYMBOLS[family.operations[0]]}{" "}
                      {OPERATION_SYMBOLS[family.operations[1]]}
                    </span>
                  </div>

                  <div className="setup-chip-row">
                    {family.operations.map((operation) => (
                      <label className="setup-chip" key={operation}>
                        <input
                          checked={draft.operations.includes(operation)}
                          onChange={() =>
                            onDraftChange((current) => toggleOperation(current, operation))
                          }
                          type="checkbox"
                        />
                        <span className="setup-chip-symbol" aria-hidden="true">
                          {OPERATION_SYMBOLS[operation]}
                        </span>
                        <strong>{OPERATION_LABELS[operation]}</strong>
                        <span className="setup-chip-check" aria-hidden="true">✓</span>
                      </label>
                    ))}
                  </div>

                  <p className="setup-family-hint">{family.hint}</p>

                  <div
                    aria-label={`${groupLabel} number ranges`}
                    className="setup-ranges"
                    role="group"
                  >
                    {SIDES.map(({ side, label, aria }) => (
                      <div className="setup-range-row" key={side}>
                        <span className="setup-range-label">{label}</span>
                        <span className="setup-range-inputs">
                          <input
                            aria-label={`${groupLabel} ${aria} minimum`}
                            disabled={!active}
                            inputMode="text"
                            onChange={(event) => {
                              const value = event.target.value;
                              onDraftChange((current) =>
                                updateRange(current, family.group, side, "min", value),
                              );
                            }}
                            type="text"
                            value={draft.ranges[family.group][side].min}
                          />
                          <span className="setup-range-to">to</span>
                          <input
                            aria-label={`${groupLabel} ${aria} maximum`}
                            disabled={!active}
                            inputMode="text"
                            onChange={(event) => {
                              const value = event.target.value;
                              onDraftChange((current) =>
                                updateRange(current, family.group, side, "max", value),
                              );
                            }}
                            type="text"
                            value={draft.ranges[family.group][side].max}
                          />
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="section-heading timing-heading">
            <div>
              <p className="section-kicker">Step 02</p>
              <h2>Pick a round length</h2>
            </div>
          </div>

          <div className="duration-options" role="radiogroup" aria-label="Round length">
            {DURATION_OPTIONS.map((duration) => (
              <label
                className={draft.duration === duration ? "duration active" : "duration"}
                key={duration}
              >
                <input
                  checked={draft.duration === duration}
                  name="duration"
                  onChange={() => onDraftChange((current) => ({ ...current, duration }))}
                  type="radio"
                  value={duration}
                />
                <strong>{duration < 60 ? duration : duration / 60}</strong>
                <span>{duration < 60 ? "sec" : "min"}</span>
              </label>
            ))}
          </div>

          <label className="setup-switch">
            <span className="setup-switch-title">Practice mode</span>
            <span className="setup-switch-description">
              Show right or wrong after each answer. Scores still count.
            </span>
            <input
              checked={practiceMode}
              onChange={(event) => onPracticeModeChange(event.target.checked)}
              type="checkbox"
            />
            <span className="setup-switch-track" aria-hidden="true">
              <span className="setup-switch-thumb" />
            </span>
          </label>
        </fieldset>

        {hasErrors ? (
          <div className="settings-errors" id="settings-errors" role="alert">
            {validation.errors.map((error) => (
              <p key={error}>{error}</p>
            ))}
          </div>
        ) : null}

        {historyNotice ? (
          <p className="history-notice" role="status">
            {historyNotice}
          </p>
        ) : null}

        <div className="setup-start-bar">
          <div className="setup-start-summary">
            <p className="setup-start-title">
              <span
                className="setup-category-badge"
                key={currentCategory.id}
                data-category={currentCategory.id}
                style={categoryStyle(currentCategory.color)}
              >
                <span className="setup-category-dot" aria-hidden="true" />
                {currentCategory.label}
              </span>
              <span className="visually-hidden">: </span>
              <span className="setup-start-detail">
                {operationSummary(draft.operations)} · {shortDuration(draft.duration)}
              </span>
            </p>
            <p className="setup-start-hint">
              <kbd>Esc</kbd> submits each answer
            </p>
          </div>
          <button
            aria-describedby={hasErrors ? "settings-errors" : undefined}
            className="start-button"
            disabled={!validation.settings}
            type="submit"
          >
            Start {durationAdjective(draft.duration)} round{" "}
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </form>
    </section>
  );
}
