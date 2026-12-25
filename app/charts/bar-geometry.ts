import type { BarKind, BarRow } from "./bar-chart";

const RIGHT = 14;
const TOP = 20;
const BOTTOM = 46;
const MIN_LEFT = 46;
const MAX_BAR = 54;
/** Clear space between the axis title and the highest printed value. */
const TITLE_ROOM = 14;
/** Rough advance widths of the 12px chart text, so nothing has to be measured. */
const LABEL_CHAR = 6.7;
const VALUE_CHAR = 7.4;

export interface Segment {
  kind: BarKind;
  /** Top edge of the front face. */
  y: number;
  height: number;
  /** Whether the lit top face shows, i.e. nothing is stacked on it. */
  capped: boolean;
}

export interface Bar {
  x: number;
  width: number;
  segments: Segment[];
  /** Hover area. */
  bandX: number;
  center: number;
  value: string;
  valueY: number;
  /** Null when dropped to leave room for its neighbours. */
  labelX: number | null;
}

export interface BarLayout {
  left: number;
  right: number;
  top: number;
  plotHeight: number;
  band: number;
  depth: number;
  ticks: { value: number; y: number }[];
  bars: Bar[];
  valuesFit: boolean;
  averageY: number | null;
}

/** 1234.5 → "1,234.5", with a true minus sign. */
export function formatValue(value: number): string {
  return value
    .toLocaleString("en-US", { maximumFractionDigits: 2 })
    .replace(/^-/, "−");
}

function axisTicks(low: number, high: number, wholeNumbers: boolean): number[] {
  const raw = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].map((m) => m * power).find((step) => step >= raw - 1e-9) ?? raw;
  const step = wholeNumbers ? Math.max(1, nice) : nice;
  const ticks: number[] = [];
  for (let i = Math.floor(low / step + 1e-9); ; i += 1) {
    ticks.push(Number((i * step).toFixed(6)));
    if (i * step >= high - 1e-9) return ticks;
  }
}

/** Positive values stack up from zero, negative ones down from it. */
function extent(row: BarRow): { low: number; high: number } {
  let low = 0;
  let high = 0;
  for (const [value] of row.segments) {
    if (value < 0) low += value;
    else high += value;
  }
  return { low, high };
}

function stack(row: BarRow, y: (value: number) => number): Segment[] {
  const drawn = row.segments.filter(([value]) => value !== 0);
  const lastPositive = drawn.findLastIndex(([value]) => value > 0);
  let up = 0;
  let down = 0;
  return drawn.map(([value, kind], index) => {
    const from = value > 0 ? up : down;
    const to = from + value;
    if (value > 0) up = to;
    else down = to;
    const top = y(Math.max(from, to));
    return {
      kind,
      y: top,
      height: y(Math.min(from, to)) - top,
      capped: value > 0 ? index === lastPositive : from === 0 && lastPositive < 0,
    };
  });
}

interface LayoutInput {
  rows: readonly BarRow[];
  width: number;
  height: number;
  unit: string;
  average: number | null;
  showValues: boolean;
}

export function layoutBars({
  rows,
  width,
  height,
  unit,
  average,
  showValues,
}: LayoutInput): BarLayout {
  const extents = rows.map(extent);
  const highest = Math.max(0, ...extents.map((e) => e.high));
  const wholeNumbers = rows.every((row) => row.segments.every(([value]) => Number.isInteger(value)));
  // Only an empty chart needs a made-up top; small fractions keep their own scale.
  const dataLow = Math.min(0, average ?? 0, ...extents.map((e) => e.low));
  const dataHigh = Math.max(highest, average ?? 0);
  const ticks = axisTicks(dataLow, dataHigh === dataLow ? 1 : dataHigh, wholeNumbers);
  const low = ticks[0];
  const high = ticks[ticks.length - 1];

  const tickChars = Math.max(...ticks.map((tick) => formatValue(tick).length + unit.length));
  const left = Math.max(MIN_LEFT, Math.ceil(tickChars * LABEL_CHAR) + 12);
  const right = width - RIGHT;
  const plotWidth = Math.max(right - left, 1);
  const band = plotWidth / Math.max(rows.length, 1);

  // Under 3px a bar there is no room for gaps, so the bars join up.
  const joined = band < 3;
  const barWidth = Math.max(2, Math.round(Math.min(MAX_BAR, band * 0.62)));
  const room = Math.min(9, band - barWidth - 1, barWidth * 0.4);
  const depth = joined || room < 2 ? 0 : room;

  const values = rows.map(
    (row) => row.over ?? formatValue(row.segments.reduce((sum, [value]) => sum + value, 0)),
  );
  const valueChars = Math.max(0, ...values.map((value) => value.length));
  const valuesFit = showValues && valueChars * VALUE_CHAR + 4 <= band;

  // Lower the plot when the tallest bar's value would run into the axis title.
  const above = depth + (valuesFit ? 17 + TITLE_ROOM : 2);
  const share = (high - highest) / (high - low);
  const fullHeight = height - BOTTOM;
  const top = Math.max(TOP, (above - fullHeight * share) / (1 - share || 1));
  const plotHeight = fullHeight - top;
  const y = (value: number) => top + (plotHeight * (high - value)) / (high - low);

  const labelWidth = Math.max(0, ...rows.map((row) => row.label.length)) * LABEL_CHAR;
  const every = Math.max(1, Math.ceil(Math.max(46, labelWidth + 6) / band));

  const bars = rows.map((row, index): Bar => {
    const bandX = left + band * index;
    const center = bandX + band / 2;
    const x = Math.round(joined ? bandX : center - (barWidth + depth) / 2);
    const labelled = (rows.length - 1 - index) % every === 0;
    return {
      x,
      width: joined ? Math.max(2, Math.round(bandX + band) - x) : barWidth,
      segments: stack(row, y),
      bandX,
      center,
      value: values[index],
      valueY: y(extents[index].high) - depth - 5,
      labelX: labelled ? Math.min(center, width - labelWidth / 2) : null,
    };
  });

  return {
    left,
    right,
    top,
    plotHeight,
    band,
    depth,
    ticks: ticks.map((value) => ({ value, y: y(value) })),
    bars,
    valuesFit,
    averageY: average === null ? null : y(average),
  };
}
