"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { GameRun } from "./game-domain";

const HEIGHT = 136;
const PAD = { top: 18, right: 14, bottom: 24, left: 32 };
const MAX_POINTS = 30;
/** Rough advance width of one 11px label glyph, for collision checks. */
const LABEL_CHAR_WIDTH = 7;
const LABEL_HEIGHT = 14;
const TOOLTIP_HALF_WIDTH = 66;
const TOOLTIP_HEIGHT = 50;

type Anchor = "start" | "middle" | "end";

interface PointLabel {
  index: number;
  text: string;
  x: number;
  y: number;
  anchor: Anchor;
}

function labelSpan(label: PointLabel): [number, number] {
  const width = label.text.length * LABEL_CHAR_WIDTH;
  if (label.anchor === "start") return [label.x, label.x + width];
  if (label.anchor === "end") return [label.x - width, label.x];
  return [label.x - width / 2, label.x + width / 2];
}

function labelsCollide(a: PointLabel, b: PointLabel): boolean {
  const [aLeft, aRight] = labelSpan(a);
  const [bLeft, bRight] = labelSpan(b);
  return aLeft < bRight + 4 && bLeft < aRight + 4 && Math.abs(a.y - b.y) < LABEL_HEIGHT;
}

interface ScoreTrendProps {
  /** Completed runs for a single category and duration, in any order. */
  runs: readonly GameRun[];
  /** Names the bracket in the accessible summary, e.g. "Times tables 1-minute". */
  bracketLabel: string;
  /** Series color (any CSS color, e.g. `var(--cat-classic)`); text stays in ink. */
  color: string;
  formatDate: (isoDate: string) => string;
}

function niceBounds(scores: number[]): [number, number] {
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const spread = Math.max(max - min, 4);
  const lower = Math.max(0, Math.floor(min - spread * 0.2));
  const upper = Math.ceil(max + spread * 0.2);
  return [lower, upper];
}

/** Line of scores over time for one bracket, with a hover/keyboard readout. */
export default function ScoreTrend({ runs, bracketLabel, color, formatDate }: ScoreTrendProps) {
  // SVG ids are referenced from url(); keep them to safe characters.
  const gradientId = `trend-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const points = useMemo(
    () =>
      [...runs]
        .sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt))
        .slice(-MAX_POINTS),
    [runs],
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  // Only keyboard exploration is announced; hover would flood screen readers.
  const [announce, setAnnounce] = useState(false);

  const hasPlot = points.length >= 2;

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
    // Re-run when the plot appears: with fewer than 2 points nothing is
    // rendered, so there is no element to observe until the data grows.
  }, [hasPlot]);

  if (!hasPlot) return null;

  const scores = points.map((run) => run.correctCount);
  const [yMin, yMax] = niceBounds(scores);
  const plotWidth = Math.max(0, width - PAD.left - PAD.right);
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const x = (index: number) =>
    PAD.left + (index * plotWidth) / (points.length - 1);
  const y = (score: number) =>
    PAD.top + plotHeight - ((score - yMin) / (yMax - yMin)) * plotHeight;
  const ticks = [...new Set([yMin, Math.round((yMin + yMax) / 2), yMax])];
  const path = points
    .map((run, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(run.correctCount)}`)
    .join(" ");
  const plotBottomY = PAD.top + plotHeight;
  const area = `${path} L${x(points.length - 1)},${plotBottomY} L${x(0)},${plotBottomY} Z`;

  const bestScore = Math.max(...scores);
  const bestIndex = scores.lastIndexOf(bestScore);
  const latestIndex = points.length - 1;
  const lastScore = scores[latestIndex];
  const activeRun = active === null ? null : points[active];

  const plotRight = width - PAD.right;
  const plotBottom = PAD.top + plotHeight;
  const labelFor = (index: number, text: string): PointLabel => {
    const half = (text.length * LABEL_CHAR_WIDTH) / 2;
    const px = x(index);
    let anchor: Anchor = "middle";
    if (index === latestIndex || px + half > plotRight) anchor = "end";
    else if (px - half < PAD.left) anchor = "start";
    const dx = anchor === "start" ? -4 : anchor === "end" ? 4 : 0;
    return { index, text, x: px + dx, y: y(scores[index]) - 10, anchor };
  };
  const latestLabel = labelFor(
    latestIndex,
    bestIndex === latestIndex ? `Best ${bestScore}` : String(lastScore),
  );
  const labels: PointLabel[] = [latestLabel];
  if (bestIndex !== latestIndex) {
    const bestLabel = labelFor(bestIndex, `Best ${bestScore}`);
    labels.unshift(bestLabel);
    if (labelsCollide(bestLabel, latestLabel)) {
      // Latest sits below the best, so try its label under the dot; drop it if
      // that would run into the date axis.
      const below = { ...latestLabel, y: y(scores[latestIndex]) + 18 };
      labels.pop();
      if (below.y <= plotBottom - 2 && !labelsCollide(bestLabel, below)) {
        labels.push(below);
      }
    }
  }

  const nearestIndex = (clientX: number, rect: DOMRect) => {
    const ratio = (clientX - rect.left - PAD.left) / Math.max(plotWidth, 1);
    return Math.min(latestIndex, Math.max(0, Math.round(ratio * latestIndex)));
  };

  const handlePointer = (event: PointerEvent<SVGSVGElement>) => {
    setAnnounce(false);
    setActive(nearestIndex(event.clientX, event.currentTarget.getBoundingClientRect()));
  };

  const handlePointerLeave = (event: PointerEvent<SVGSVGElement>) => {
    // Touch fires pointerleave right after lifting; keep the tapped readout.
    if (event.pointerType === "mouse") setActive(null);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setAnnounce(true);
    const step = event.key === "ArrowLeft" ? -1 : 1;
    setActive((current) =>
      Math.min(latestIndex, Math.max(0, (current ?? latestIndex) + step)),
    );
  };

  const first = scores[0];
  const summary = `Score trend for your last ${points.length} ${bracketLabel} rounds: from ${first} to ${lastScore}, best ${bestScore}. Use the left and right arrow keys to read each round.`;

  return (
    <figure className="trend" style={{ "--trend-color": color } as CSSProperties}>
      <figcaption className="trend-caption">
        <span>Score trend</span>
        <span className="trend-range">Last {points.length} rounds</span>
      </figcaption>
      <div className="trend-plot" ref={wrapRef} style={{ height: HEIGHT }}>
        {width > 0 ? (
          <svg
            aria-label={summary}
            className={active === null ? "trend-svg" : "trend-svg is-active"}
            height={HEIGHT}
            onBlur={() => setActive(null)}
            onFocus={() => setActive((current) => current ?? latestIndex)}
            onKeyDown={handleKeyDown}
            onPointerDown={handlePointer}
            onPointerLeave={handlePointerLeave}
            onPointerMove={handlePointer}
            role="img"
            tabIndex={0}
            width={width}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop className="trend-fill-stop" offset="0%" stopOpacity={0.28} />
                <stop className="trend-fill-stop" offset="100%" stopOpacity={0} />
              </linearGradient>
            </defs>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  className="trend-grid"
                  x1={PAD.left}
                  x2={plotRight}
                  y1={y(tick)}
                  y2={y(tick)}
                />
                <text className="trend-axis" x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">
                  {tick}
                </text>
              </g>
            ))}
            {formatDate(points[0].endedAt) !== formatDate(points[latestIndex].endedAt) ? (
              <text className="trend-axis" x={PAD.left} y={HEIGHT - 6}>
                {formatDate(points[0].endedAt)}
              </text>
            ) : null}
            <text className="trend-axis" x={plotRight} y={HEIGHT - 6} textAnchor="end">
              {formatDate(points[latestIndex].endedAt)}
            </text>

            {active !== null ? (
              <line
                className="trend-crosshair"
                x1={x(active)}
                x2={x(active)}
                y1={PAD.top - 6}
                y2={plotBottom}
              />
            ) : null}

            <path className="trend-area" d={area} fill={`url(#${gradientId})`} />
            {/* pathLength=1 lets CSS draw the line in with a 0→1 dash offset. */}
            <path className="trend-line" d={path} pathLength={1} />

            {[bestIndex, latestIndex]
              .filter((index, position, all) => all.indexOf(index) === position)
              .map((index) => (
                <circle
                  className="trend-dot trend-dot-mark"
                  cx={x(index)}
                  cy={y(scores[index])}
                  key={index}
                  r={4}
                />
              ))}
            {labels.map((label) => (
              <text
                className="trend-label"
                key={label.index}
                textAnchor={label.anchor}
                x={label.x}
                y={label.y}
              >
                {label.text}
              </text>
            ))}

            {active !== null ? (
              <circle className="trend-dot active" cx={x(active)} cy={y(scores[active])} r={5} />
            ) : null}
          </svg>
        ) : null}

        {activeRun && active !== null ? (
          <div
            className="trend-tooltip"
            style={{
              left: Math.min(
                Math.max(x(active), TOOLTIP_HALF_WIDTH),
                Math.max(TOOLTIP_HALF_WIDTH, width - TOOLTIP_HALF_WIDTH),
              ),
              // Sit above the point, or flip below it near the top edge.
              top:
                y(scores[active]) - TOOLTIP_HEIGHT - 10 >= 0
                  ? y(scores[active]) - TOOLTIP_HEIGHT - 10
                  : y(scores[active]) + 12,
            }}
          >
            <strong>{activeRun.correctCount} correct</strong>
            <span>
              {formatDate(activeRun.endedAt)} · {Math.round(activeRun.accuracy)}%
            </span>
          </div>
        ) : null}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {activeRun && announce
          ? `${activeRun.correctCount} correct on ${formatDate(activeRun.endedAt)}`
          : ""}
      </p>
    </figure>
  );
}
