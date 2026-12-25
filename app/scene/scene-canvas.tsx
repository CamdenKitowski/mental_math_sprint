"use client";

import { useEffect, useRef } from "react";
import { scene } from "./scene";

/** The one canvas behind every screen. */
export default function SceneCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => (ref.current ? scene.mount(ref.current) : undefined), []);

  return <canvas aria-hidden="true" id="scene" ref={ref} />;
}
