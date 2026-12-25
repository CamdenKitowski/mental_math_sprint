import { scene } from "./scene/scene";

/** Leftover pieces allowed over a live problem. */
const MAX_LEFTOVERS = 12;

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface GhostOptions {
  /** Changes the copy before it is shown, e.g. to put the previous problem back in it. */
  prepare?: (copy: HTMLElement) => void;
}

type GhostKind = "yes" | "no" | "join";

/** An inert copy of `element`, safe to put in the page next to it. */
function ghost(element: HTMLElement, kind: GhostKind, { prepare }: GhostOptions): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  prepare?.(copy);
  for (const node of [copy, ...copy.querySelectorAll("[id], [name]")]) {
    node.removeAttribute("id");
    node.removeAttribute("name");
  }
  copy.classList.add("ghost", kind);
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  return copy;
}

/** Removes `copy` when its animation ends or is cancelled, even if React has already removed its parent. */
function removeAfter(animation: Animation, copy: HTMLElement): void {
  const remove = () => copy.remove();
  animation.finished.then(remove, remove);
}

/** Old pieces must never pile up over the live problem. */
function sweep(parent: ParentNode): void {
  const pieces = [...parent.querySelectorAll(":scope > .ghost")];
  pieces.slice(0, -MAX_LEFTOVERS).forEach((piece) => piece.remove());
}

/** A random number between -size/2 and size/2. */
const jitter = (size: number) => (Math.random() - 0.5) * size;

type Point = readonly [x: number, y: number];

/** Corners of an uneven grid over the element, in percent. The outer edge overhangs, so nothing is cut off. */
function crackGrid(cols: number, rows: number): Point[][] {
  const corner = (index: number, count: number) => {
    if (index === 0) return -8;
    if (index === count) return 108;
    return (index / count) * 100 + jitter(70 / count);
  };
  return Array.from({ length: rows + 1 }, (_, row) =>
    Array.from({ length: cols + 1 }, (_, col): Point => [corner(col, cols), corner(row, rows)]),
  );
}

interface PiecesOptions extends GhostOptions {
  cols: number;
  rows: number;
  ms: number;
  /** How far the pieces travel. */
  power: number;
  /** Plays it backwards: the pieces come together. */
  join?: boolean;
}

/** Cuts copies of `element` into pieces that fly apart, or together. */
function animatePieces(
  element: HTMLElement,
  kind: GhostKind,
  { cols, rows, ms, power, join = false, prepare }: PiecesOptions,
): void {
  const parent = element.parentNode;
  if (!parent) return;
  const grid = crackGrid(cols, rows);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const corners = [grid[row][col], grid[row][col + 1], grid[row + 1][col + 1], grid[row + 1][col]];
      const centreX = (col + 0.5) / cols - 0.5;
      const centreY = (row + 0.5) / rows - 0.5;

      const piece = ghost(element, kind, { prepare });
      piece.style.clipPath = `polygon(${corners
        .map(([x, y]) => `${x.toFixed(1)}% ${y.toFixed(1)}%`)
        .join(",")})`;
      piece.style.transformOrigin = `${(centreX + 0.5) * 100}% ${(centreY + 0.5) * 100}%`;
      parent.append(piece);

      const away: Keyframe = {
        transform:
          `perspective(900px) translate3d(${centreX * 95 * power + jitter(14)}vw, ` +
          `${centreY * 85 * power + jitter(12)}vh, ${Math.random() * 420 - 60}px) ` +
          `rotate3d(${jitter(1)}, ${jitter(1)}, .4, ${jitter(220)}deg)`,
        opacity: 0,
      };
      const home: Keyframe = {
        transform: "perspective(900px) translate3d(0,0,0) rotate3d(1,1,.4,0deg)",
        opacity: join ? 1 : 0.8,
      };
      const animation = piece.animate(join ? [away, home] : [home, away], {
        duration: ms,
        easing: join ? "cubic-bezier(.3,.0,.1,1)" : "cubic-bezier(.05,.7,.3,1)",
        fill: "both",
      });
      removeAfter(animation, piece);
    }
  }
}

/** A right answer: a copy of `element` flies over the viewer's shoulder. */
export function flyPast(element: HTMLElement, options: GhostOptions = {}): void {
  const parent = element.parentNode;
  if (!parent || prefersReducedMotion()) return;
  const copy = ghost(element, "yes", options);
  parent.append(copy);
  const animation = copy.animate(
    [
      { transform: "perspective(900px) translate3d(0,0,0)", opacity: 0.75 },
      { transform: "perspective(900px) translate3d(0,-14vh,420px)", opacity: 0.35, offset: 0.45 },
      { transform: "perspective(900px) translate3d(0,-26vh,760px)", opacity: 0 },
    ],
    { duration: 300, easing: "cubic-bezier(.3,.2,.6,1)", fill: "both" },
  );
  removeAfter(animation, copy);
  sweep(parent);
}

/** A wrong answer: a copy of `element` breaks into pieces. */
export function shatter(element: HTMLElement, options: GhostOptions = {}): void {
  const parent = element.parentNode;
  if (!parent || prefersReducedMotion()) return;
  animatePieces(element, "no", { ...options, cols: 6, rows: 2, ms: 460, power: 1 });
  sweep(parent);
}

/** A new problem comes up out of the depth: past 90% of full size by 120 ms. */
export function fromDepth(element: HTMLElement): void {
  element.getAnimations().forEach((animation) => animation.cancel());
  if (prefersReducedMotion()) return;
  element.animate(
    [
      { transform: "perspective(900px) translate3d(0,0,-1500px)", opacity: 0.35 },
      { transform: "perspective(900px) translate3d(0,0,0)", opacity: 1 },
    ],
    { duration: 260, easing: "cubic-bezier(.04,.92,.12,1)" },
  );
}

const ASSEMBLE_MS = 720;

/** A result number comes together out of pieces, with glass from the scene. */
export function assemble(element: HTMLElement): void {
  const parent = element.parentNode;
  if (!parent || prefersReducedMotion()) return;
  // Called again (React runs effects twice in development): start over.
  parent.querySelectorAll(":scope > .ghost.join").forEach((piece) => piece.remove());
  scene.assemble();
  animatePieces(element, "join", { cols: 6, rows: 3, ms: ASSEMBLE_MS, power: 1.1, join: true });
  // Hidden by an animation, not a style: however it ends, the number is visible again.
  element.animate({ opacity: [0, 0] }, ASSEMBLE_MS);
}
