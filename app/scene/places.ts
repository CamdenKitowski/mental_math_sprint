import type { ScenePlace } from "./scene";

export type Vec3 = readonly [number, number, number];

export interface Place {
  /** Where the camera stands and what it looks at. */
  pos: Vec3;
  look: Vec3;
  /** Where the subject sits on wide screens: -1 left, 1 right. */
  shift: number;
  /** Scene brightness. */
  dim: number;
  /** Brightness in narrow windows, where the subject is behind text; 60% of `dim` if missing. */
  narrowDim?: number;
  /** Keeps moving when idle. */
  alive?: boolean;
  /** The camera does not back away on narrow screens. */
  fixed?: boolean;
  /** The subject scrolls away with the page. */
  scrolls?: boolean;
}

/** The field of 80 tiles lies this far to the right of the signs. */
export const FIELD_X = 26;

export const PLACES: Readonly<Record<ScenePlace, Place>> = {
  sprint: { pos: [0, 0, 12], look: [0, 0, 0], shift: 0, dim: 1, alive: true, fixed: true },
  scores: { pos: [9, 2.2, 10], look: [0, 0.6, 0], shift: 0, dim: 0.55 },
  missed: { pos: [-9, 2.2, 10], look: [0, 0.6, 0], shift: 0, dim: 0.55 },
  results: { pos: [-6, 5.4, 18], look: [0, 0.5, 0], shift: 0.3, dim: 0.5 },
  play: { pos: [0, 0, -6], look: [0, 0, -20], shift: 0, dim: 1, fixed: true },
  eighty: { pos: [21.5, 7, 13.5], look: [FIELD_X, -1.6, 0], shift: 0.42, dim: 1, alive: true, scrolls: true },
  quiz: { pos: [FIELD_X, 0, -6], look: [FIELD_X, 0, -20], shift: 0, dim: 1, fixed: true },
  "quiz-results": { pos: [27.6, 13, 12.2], look: [FIELD_X, -1.9, 1.5], shift: 0.42, dim: 1, scrolls: true },
  dashboard: { pos: [33, 1.6, 9], look: [FIELD_X, -1.4, 0], shift: 0, dim: 0.45, narrowDim: 0.14 },
};
