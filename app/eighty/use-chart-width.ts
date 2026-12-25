"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * Tracks an element's content width so an SVG chart can be drawn at real pixel
 * size. Width is 0 until the element is measured (and while its tab is hidden);
 * render the chart only when it is greater than 0.
 */
export function useChartWidth<T extends HTMLElement = HTMLDivElement>(): [
  RefObject<T | null>,
  number,
] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}
