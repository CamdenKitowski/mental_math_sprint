import { prefersReducedMotion } from "./motion";

/* ---------- Tooltip: one element for anything with data-tip ---------- */

let tip: HTMLDivElement | null = null;
/** What the visible tooltip describes. */
let tipOwner: Element | null = null;

function getTip(): HTMLDivElement {
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.hidden = true;
    // Not a live region: it would read out every bar the pointer crosses.
    tip.setAttribute("aria-hidden", "true");
  }
  if (!tip.isConnected) document.body.append(tip);
  return tip;
}

/** Shows the `data-tip` text of `element` above the viewport point, or below it near the top edge. */
export function showTipFor(element: Element, x: number, y: number): void {
  const text = element.getAttribute("data-tip");
  if (!text) {
    hideTip();
    return;
  }
  const box = getTip();
  tipOwner = element;
  if (box.textContent !== text) box.textContent = text;
  box.hidden = false;
  const { width, height } = box.getBoundingClientRect();
  const maxLeft = document.documentElement.clientWidth - width - 8;
  const left = Math.max(8, Math.min(maxLeft, x - width / 2));
  const above = y - height - 16;
  const top = above < 4 ? y + 20 : above;
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

export function hideTip(): void {
  tipOwner = null;
  if (tip) tip.hidden = true;
}

function installTips(signal: AbortSignal): void {
  const passive = { passive: true, signal };

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      const owner = closest(event.target, "[data-tip]");
      if (owner) showTipFor(owner, event.clientX, event.clientY);
      else hideTip();
    },
    passive,
  );
  // A tap shows the tooltip and a second tap hides it. Scrolling ends in pointercancel, not pointerup.
  document.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType !== "touch") return;
      const owner = closest(event.target, "[data-tip]");
      if (owner && owner !== tipOwner) showTipFor(owner, event.clientX, event.clientY);
      else hideTip();
    },
    passive,
  );
  // Capture, because scrolling inside a wide table doesn't bubble.
  document.addEventListener("scroll", hideTip, { ...passive, capture: true });
  document.documentElement.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") hideTip();
  }, passive);
  // Only when focus leaves the chart being read: a tap moves focus after its tooltip is up.
  document.addEventListener(
    "focusout",
    (event) => {
      if (event.target instanceof Element && event.target.contains(tipOwner)) hideTip();
    },
    { signal },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") hideTip();
    },
    { signal },
  );
  window.addEventListener("hashchange", hideTip, { signal });
  window.addEventListener("popstate", hideTip, { signal });
}

/* ---------- Slabs that lean to the pointer, then settle flat ---------- */

const MAX_LEAN_DEG = 5;
const SETTLE_AFTER_MS = 220;
/** Just over the .slab transition. */
const SETTLED_MS = 260;
/** Things to read closely or type in keep their slab flat. */
const FLAT_PARTS = "table, .chart, input, select, textarea, .pair";

function installLeaningSlabs(signal: AbortSignal): void {
  let leaning: HTMLElement | null = null;
  let timer = 0;

  const settle = () => {
    window.clearTimeout(timer);
    const slab = leaning;
    if (!slab) return;
    leaning = null;
    for (const name of ["--rx", "--ry", "--lean"]) slab.style.removeProperty(name);
    window.setTimeout(() => {
      if (leaning !== slab) slab.classList.remove("tilting");
    }, SETTLED_MS);
  };

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "mouse" || prefersReducedMotion()) return;
      const slab = closest(event.target, ".slab");
      if (leaning !== slab) settle();
      if (!(slab instanceof HTMLElement)) return;

      const box = slab.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      slab.style.setProperty("--mx", `${(x + 0.5) * 100}%`);
      slab.style.setProperty("--my", `${(y + 0.5) * 100}%`);
      // A slab taller than the window would swing its far end away from the pointer.
      if (box.height > window.innerHeight || closest(event.target, FLAT_PARTS)) {
        settle();
        return;
      }

      leaning = slab;
      // Large slabs lean less, so their edges travel about as far as a small one's.
      const degrees = MAX_LEAN_DEG * Math.min(1, 700 / Math.max(box.width, box.height));
      slab.classList.add("tilting");
      slab.style.setProperty("--ry", `${(x * degrees).toFixed(2)}deg`);
      slab.style.setProperty("--rx", `${(-y * degrees).toFixed(2)}deg`);
      slab.style.setProperty("--lean", (-x * 2).toFixed(2));
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_AFTER_MS);
    },
    { passive: true, signal },
  );
  document.documentElement.addEventListener("pointerleave", settle, { signal });
  signal.addEventListener("abort", settle);
}

function closest(target: EventTarget | null, selector: string): Element | null {
  return target instanceof Element ? target.closest(selector) : null;
}

/** Installs the page-wide pointer effects (leaning slabs, tooltips). Returns the clean-up. */
export function installShellEffects(): () => void {
  const controller = new AbortController();
  installTips(controller.signal);
  installLeaningSlabs(controller.signal);
  return () => {
    controller.abort();
    hideTip();
    tip?.remove();
    tip = null;
  };
}
