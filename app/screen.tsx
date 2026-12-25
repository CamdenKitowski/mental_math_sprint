"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "./motion";
import { scene, type ScenePlace } from "./scene/scene";

const APP_TITLE = "Arithmetic Sprint";
const ENTER_MS = 650;
const EXIT_MS = 310;

interface Leaving {
  place: ScenePlace;
  copy: HTMLElement;
  top: number;
}

/** The screen that has just been taken out of the page; the next one flies it away. */
let leaving: Leaving | null = null;

/**
 * The server always sends the home screen. When the page is opened at another
 * address, home only stands in until that screen renders, so it must not fly away.
 */
let homeIsStandIn = typeof window !== "undefined" && window.location.hash.length > 1;

/** A lifeless copy of a screen, for its leaving animation. */
function copyScreen(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.classList.remove("enter");
  copy.querySelectorAll(".ghost").forEach((node) => node.remove());
  copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  copy.querySelectorAll("input[name]").forEach((node) => node.removeAttribute("name"));
  return copy;
}

function flyAway({ copy, top }: Leaving, dx: number, dz: number): void {
  document.querySelectorAll(".exit").forEach((node) => node.remove());
  if (prefersReducedMotion()) return;
  const wrap = document.createElement("div");
  wrap.className = "exit";
  wrap.inert = true;
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.top = `${top}px`;
  wrap.style.setProperty("--top", `${top}px`);
  wrap.style.setProperty("--dx", String(dx));
  wrap.style.setProperty("--dz", String(dz));
  wrap.append(copy);
  document.body.append(wrap);
  window.setTimeout(() => wrap.remove(), EXIT_MS);
}

interface ScreenProps {
  /** Where this screen is in the 3D space; also its `s-<name>` class. */
  name: ScenePlace;
  /** Browser tab title; omit on the home screen. */
  title?: string;
  /** A running round or quiz: full height, nothing else on the page. */
  live?: boolean;
  /** The last ten seconds of a live screen. */
  urgent?: boolean;
  labelledBy?: string;
  children: ReactNode;
}

/** One screen: moves the camera to its place and animates its arrival and exit. */
export default function Screen({
  name,
  title,
  live = false,
  urgent = false,
  labelledBy,
  children,
}: ScreenProps) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let timer = 0;
    if (name !== "sprint") homeIsStandIn = false;

    if (leaving) {
      const [fromX, , fromZ] = scene.position(leaving.place);
      const [toX, , toZ] = scene.position(name);
      const dx = Math.abs(toX - fromX) > 5 ? Math.sign(toX - fromX) : 0;
      const dz = toZ <= fromZ ? 1 : -1;
      flyAway(leaving, dx, dz);
      leaving = null;
      element.style.setProperty("--dx", String(dx));
      element.style.setProperty("--dz", String(dz));
      element.classList.add("enter");
      timer = window.setTimeout(() => element.classList.remove("enter"), ENTER_MS);
      // Start readers at the new heading, unless they are on its tab in the top bar.
      if (!live && !document.activeElement?.matches('[role="tab"][aria-selected="true"]')) {
        element.querySelector("h1")?.focus({ preventScroll: true });
      }
    }
    window.scrollTo(0, 0);
    scene.goTo(name);

    return () => {
      window.clearTimeout(timer);
      if (homeIsStandIn) return;
      leaving = {
        place: name,
        copy: copyScreen(element),
        // Not the element's own place: React may already have put the next screen above it.
        top: (document.getElementById("view")?.offsetTop ?? 0) - window.scrollY,
      };
    };
  }, [live, name]);

  useLayoutEffect(() => {
    scene.urgent(urgent);
  }, [urgent]);

  useLayoutEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = `${title} | ${APP_TITLE}`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <main
      aria-labelledby={labelledBy}
      className={`screen s-${name}${live ? " live" : ""}${urgent ? " urgent" : ""}`}
      ref={ref}
    >
      {children}
    </main>
  );
}
