"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { useChartWidth } from "../eighty/use-chart-width";
import { hideTip, showTipFor } from "../shell-effects";
import { formatValue, layoutBars, type Bar } from "./bar-geometry";

export type BarKind = "right" | "wrong" | "skip" | "none";

export interface BarRow {
  key: string;
  /** Under the bar. */
  label: string;
  /**
   * Stacked from the axis up. Values may be negative (a net score can be);
   * those hang below the axis.
   */
  segments: readonly (readonly [value: number, kind: BarKind])[];
  /** Tooltip and spoken reading; lines split with \n. */
  tip: string;
  /** Replaces the total printed above the bar. */
  over?: string;
}

export interface BarChartProps {
  rows: readonly BarRow[];
  yTitle: string;
  xTitle: string;
  /** Added to the value axis labels, e.g. "s" or "%". */
  unit?: string;
  /** Dashed reference line. */
  average?: number | null;
  /** Prints each total above its bar, as long as they all fit. */
  showValues?: boolean;
  height?: number;
  /** Spoken summary of the chart. */
  summary: string;
}

/** Extruded bars. The top edge of the front face sits on the value. */
export default function BarChart({
  rows,
  yTitle,
  xTitle,
  unit = "",
  average = null,
  showValues = false,
  height = 260,
  summary,
}: BarChartProps) {
  const [ref, width] = useChartWidth();
  const hatchId = useId();
  /** Key of the bar being read with the arrow keys. */
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const reading = rows.findIndex((row) => row.key === readingKey);

  const stopReading = () => {
    hideTip();
    setReadingKey(null);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    // Alt or Cmd with an arrow is the browser's Back and Forward.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = rows.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = Math.min(last, reading + 1);
    else if (event.key === "ArrowLeft") next = reading < 0 ? last : Math.max(0, reading - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else {
      if (event.key === "Escape") stopReading();
      return;
    }

    event.preventDefault();
    const bar = event.currentTarget.querySelectorAll("[data-tip]")[next];
    if (!bar) return;
    setReadingKey(rows[next].key);
    const box = (bar.querySelector(".hit") ?? bar).getBoundingClientRect();
    showTipFor(bar, box.left + box.width / 2, box.top + 30);
  };

  const layout =
    width > 0 ? layoutBars({ rows, width, height, unit, average, showValues }) : null;

  return (
    <div className="chart" ref={ref} style={{ height }}>
      {layout ? (
        <svg
          aria-label={`${summary} Use the arrow keys to read each bar.`}
          height={height}
          onBlur={stopReading}
          onKeyDown={handleKeyDown}
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${width} ${height}`}
          width={width}
        >
          <defs>
            <pattern
              height="5"
              id={hatchId}
              patternTransform="rotate(45)"
              patternUnits="userSpaceOnUse"
              width="5"
            >
              <rect className="hatch" height="5" width="1.6" />
            </pattern>
          </defs>

          {layout.ticks.map(({ value, y }) => (
            <g key={value}>
              <line
                className={value === 0 ? "axis" : "grid"}
                x1={layout.left}
                x2={layout.right}
                y1={y}
                y2={y}
              />
              <text textAnchor="end" x={layout.left - 8} y={y + 4}>
                {formatValue(value)}
                {unit}
              </text>
            </g>
          ))}

          {layout.bars.map((bar, index) => (
            <g
              className={index === reading ? "on" : undefined}
              data-tip={rows[index].tip}
              key={rows[index].key}
            >
              <rect
                className="hit"
                height={layout.plotHeight}
                width={layout.band}
                x={bar.bandX}
                y={layout.top}
              />
              <BarFaces bar={bar} depth={layout.depth} hatchId={hatchId} />
            </g>
          ))}

          {layout.averageY === null ? null : (
            <path
              className="avg-edge"
              d={`M${layout.left} ${layout.averageY}H${layout.right}`}
            />
          )}
          {layout.averageY === null ? null : (
            <path className="avg" d={`M${layout.left} ${layout.averageY}H${layout.right}`} />
          )}

          {layout.bars.map((bar, index) => (
            <g className="bar-text" key={rows[index].key} textAnchor="middle">
              {layout.valuesFit ? (
                <text className="val" x={bar.center} y={bar.valueY}>
                  {bar.value}
                </text>
              ) : null}
              {bar.labelX === null ? null : (
                <text x={bar.labelX} y={height - 28}>
                  {rows[index].label}
                </text>
              )}
            </g>
          ))}

          <text x={4} y={10}>
            {yTitle}
          </text>
          <text textAnchor="middle" x={(layout.left + layout.right) / 2} y={height - 6}>
            {xTitle}
          </text>
        </svg>
      ) : null}
      <p aria-live="polite" className="visually-hidden">
        {rows[reading]?.tip.replaceAll("\n", ", ")}
      </p>
    </div>
  );
}

function BarFaces({ bar, depth, hatchId }: { bar: Bar; depth: number; hatchId: string }) {
  const { x, width } = bar;
  return bar.segments.map(({ kind, y, height, capped }, index) => {
    const face = { x, y, width, height };
    return (
      <g className={`f-${kind}`} key={index}>
        {depth > 0 ? (
          <path
            className="bs"
            d={`M${x + width} ${y}l${depth} ${-depth}v${height}l${-depth} ${depth}z`}
          />
        ) : null}
        {depth > 0 && capped ? (
          <path className="bt" d={`M${x} ${y}l${depth} ${-depth}h${width}l${-depth} ${depth}z`} />
        ) : null}
        <rect className="bf" {...face} />
        {kind === "wrong" ? <rect fill={`url("#${hatchId}")`} {...face} /> : null}
      </g>
    );
  });
}

/** Colour key for the bar kinds. */
export function BarLegend({ items }: { items: readonly (readonly [kind: BarKind, label: string])[] }) {
  return (
    <div className="legend">
      {items.map(([kind, label]) => (
        <span key={kind}>
          <i className={`f-${kind}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
