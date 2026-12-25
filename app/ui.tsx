"use client";

import { useId, type ReactNode } from "react";
import type { Operation } from "./game-domain";

export function TickIcon() {
  return (
    <svg aria-hidden="true" className="ico" viewBox="0 0 16 16">
      <path d="M2 8.5 6.2 13 14 3.5" />
    </svg>
  );
}

export function CrossIcon() {
  return (
    <svg aria-hidden="true" className="ico" viewBox="0 0 16 16">
      <path d="M3 3l10 10M13 3 3 13" />
    </svg>
  );
}

export function DashIcon() {
  return (
    <svg aria-hidden="true" className="ico" viewBox="0 0 16 16">
      <path d="M3 8h10" />
    </svg>
  );
}

/** Flat sign outlines on a 100 × 100 grid, for when the 3D scene is off. */
export const FLAT_SIGNS: Readonly<Record<Operation, string>> = {
  addition: "M38 10h24v28h28v24H62v28H38V62H10V38h28z",
  subtraction: "M10 38h80v24H10z",
  multiplication: "M27 10 50 33 73 10 90 27 67 50 90 73 73 90 50 67 27 90 10 73 33 50 10 27z",
  division: "M10 41h80v18H10zM40 12h20v20H40zM40 68h20v20H40z",
};

interface SegProps<Value extends string | number> {
  /** Read out for the whole group; not shown. */
  legend: string;
  options: readonly (readonly [value: Value, label: ReactNode])[];
  value: Value;
  onChange: (value: Value) => void;
}

/** A row of joined choices, one of which is always picked. */
export function Seg<Value extends string | number>({
  legend,
  options,
  value,
  onChange,
}: SegProps<Value>) {
  const name = useId();
  return (
    <fieldset className="seg">
      <legend className="visually-hidden">{legend}</legend>
      {options.map(([option, label]) => (
        <label key={option}>
          <input
            checked={option === value}
            name={name}
            onChange={() => onChange(option)}
            type="radio"
            value={option}
          />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}

interface SwitchProps {
  title: string;
  note: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Switch({ title, note, checked, onChange }: SwitchProps) {
  const titleId = useId();
  const noteId = useId();
  return (
    <label className="switch">
      <input
        aria-describedby={noteId}
        aria-labelledby={titleId}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        role="switch"
        type="checkbox"
      />
      <span aria-hidden="true" className="track" />
      <span className="switch-title">
        <span id={titleId}>{title}</span>
        <span className="note" id={noteId}>
          {note}
        </span>
      </span>
    </label>
  );
}
