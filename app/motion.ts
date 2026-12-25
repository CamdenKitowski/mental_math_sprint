import { scene } from "./scene/scene";

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** An inert copy of `element`, safe to put in the page next to it. */
function ghost(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll("[id], [name]")]) {
    node.removeAttribute("id");
    node.removeAttribute("name");
  }
  copy.classList.add("ghost");
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  return copy;
}

/** Removes `copy` when its animation ends or is cancelled, even if React has already removed its parent. */
function removeAfter(animation: Animation, copy: HTMLElement): void {
  const remove = () => copy.remove();
  animation.finished.then(remove, remove);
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

interface PiecesOptions {
  cols: number;
  rows: number;
  ms: number;
  /** How far the pieces travel. */
  power: number;
}

/** Cuts copies of `element` into pieces that fly together. */
function joinPieces(element: HTMLElement, { cols, rows, ms, power }: PiecesOptions): void {
  const parent = element.parentNode;
  if (!parent) return;
  const grid = crackGrid(cols, rows);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const corners = [grid[row][col], grid[row][col + 1], grid[row + 1][col + 1], grid[row + 1][col]];
      const centreX = (col + 0.5) / cols - 0.5;
      const centreY = (row + 0.5) / rows - 0.5;

      const piece = ghost(element);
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
        opacity: 1,
      };
      const animation = piece.animate([away, home], {
        duration: ms,
        easing: "cubic-bezier(.3,.0,.1,1)",
        fill: "both",
      });
      removeAfter(animation, piece);
    }
  }
}

const ASSEMBLE_MS = 720;

/** A result number comes together out of pieces, with glass from the scene. */
export function assemble(element: HTMLElement): void {
  const parent = element.parentNode;
  if (!parent || prefersReducedMotion()) return;
  // Called again (React runs effects twice in development): start over.
  parent.querySelectorAll(":scope > .ghost").forEach((piece) => piece.remove());
  scene.assemble();
  joinPieces(element, { cols: 6, rows: 3, ms: ASSEMBLE_MS, power: 1.1 });
  // Hidden by an animation, not a style: however it ends, the number is visible again.
  element.animate({ opacity: [0, 0] }, ASSEMBLE_MS);
}
