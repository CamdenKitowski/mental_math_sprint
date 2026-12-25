import type { DurationSeconds } from "./game-domain";

export function durationLabel(duration: DurationSeconds): string {
  if (duration < 60) return `${duration} seconds`;
  const minutes = duration / 60;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export function shortDuration(duration: DurationSeconds): string {
  return duration < 60 ? `${duration} sec` : `${duration / 60} min`;
}

export function durationAdjective(duration: DurationSeconds): string {
  return duration < 60 ? `${duration}-second` : `${duration / 60}-minute`;
}

export function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

export function formatResponseTime(milliseconds: number | null): string {
  if (milliseconds === null) return "—";
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

export function formatRunDate(isoDate: string): string {
  const date = new Date(isoDate);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatShortDate(isoDate: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(isoDate));
}

export function formatShortTime(isoDate: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(isoDate));
}
