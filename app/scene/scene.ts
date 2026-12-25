import { OPERATIONS, type Operation } from "../game-domain";
import { cameraAt, modelMatrix, TAN } from "./camera";
import { PLACES, type Vec3 } from "./places";
import { createRenderer, PORTAL_STEP, type Renderer, type SceneColours, type Shards } from "./renderer";
import { Spring } from "./spring";

/** Every screen is a place in the one 3D space. */
export type ScenePlace =
  | "sprint"
  | "scores"
  | "missed"
  | "results"
  | "play"
  | "eighty"
  | "quiz"
  | "quiz-results"
  | "dashboard";

export interface SignUpdate {
  op: Operation;
  on?: boolean;
  hover?: boolean;
  /** Centre and size of the sign's space on the page, in page pixels. */
  slot?: { x: number; y: number; w: number; h: number };
}

/** 0: idle, 1: raised and pale (correct), 2: lit (wrong). */
export type TileState = 0 | 1 | 2;

/** Linear light; may go above 1. */
const COLOURS: SceneColours = {
  hot: [0.03, 0.26, 1.35],
  cool: [0.5, 0.86, 1.05],
  bone: [0.7, 0.84, 1.0],
  room: [0.0022, 0.0042, 0.0125],
};

const WIDE_WINDOW = 900;
/** Distance from the setup screen's camera to the signs' plane. */
const SIGN_DISTANCE = PLACES.sprint.pos[2];
/** Frames slower than this count against the resolution. A steady 30 fps (33 ms), as in low-power mode, does not. */
const SLOW_FRAME_MS = 40;
const PULSE_MS = 420;
const SHATTER_MS = 700;
const ASSEMBLE_MS = 720;
/** Spring times, in seconds. */
const CAMERA_TIME = 0.19;
const TRAVEL_TIME = 0.13;
const SIGN_TIME = 0.15;

interface Sign {
  op: Operation;
  on: boolean;
  hover: boolean;
  slot: SignUpdate["slot"];
  springs: Record<"x" | "y" | "z" | "turnY" | "turnX" | "scale" | "lit", Spring>;
}

/**
 * One WebGL space behind all screens: the signs stand at x 0 with a corridor
 * behind them, the field of 80 tiles lies to the right with its own corridor.
 * Until `mount`, the methods only record what to show.
 */
function createScene() {
  const camera = {
    x: new Spring(0),
    y: new Spring(0),
    z: new Spring(12),
    yaw: new Spring(0),
    pitch: new Spring(0),
    shift: new Spring(0),
    dim: new Spring(1),
    /** Distance flown down the corridor. */
    travel: new Spring(0),
    alarm: new Spring(0),
    tiles: new Spring(0),
  };
  const signs = OPERATIONS.map((op, i): Sign => ({
    op,
    on: true,
    hover: false,
    slot: undefined,
    springs: {
      x: new Spring(-4.5 + i * 3),
      y: new Spring(1),
      z: new Spring(0),
      turnY: new Spring(0),
      turnX: new Spring(0),
      scale: new Spring(1),
      lit: new Spring(1),
    },
  }));

  let place: ScenePlace = "sprint";
  /** The window the slots were measured in. Only home measures them, so elsewhere they scale with the window. */
  let slotBox = { width: 1, height: 1 };
  let tileStates: readonly TileState[] = [];
  let pointer: readonly [number, number] = [0, 0];
  let burst: { start: number; ms: number; join: boolean } | null = null;
  let pulse: { start: number; wrong: boolean } | null = null;

  let canvas: HTMLCanvasElement | null = null;
  let renderer: Renderer | null = null;
  let calm: MediaQueryList | null = null;
  let unmount: (() => void) | null = null;

  /** Nothing drawn yet since mounting: the first picture starts in place, without easing. */
  let fresh = true;
  let request = 0;
  let lastFrame = 0;
  let clock = 0;
  let slowFrames = 0;
  let quality = 1;

  function box(): { width: number; height: number; aspect: number } {
    const width = canvas?.clientWidth || window.innerWidth || 1;
    const height = canvas?.clientHeight || window.innerHeight || 1;
    return { width, height, aspect: width / height };
  }

  /** Whether the subject has room beside the text: wide windows, and phones on their side. */
  function hasRoomBeside(): boolean {
    return window.innerWidth > WIDE_WINDOW || box().aspect > 1.5;
  }

  function fitCanvas(): void {
    const { width, height } = box();
    renderer?.resize(width, height, quality);
  }

  /* ---------- Targets ---------- */

  function aimCamera(): void {
    const { pos, look, shift, dim, narrowDim = dim * 0.6, fixed } = PLACES[place];
    const wide = window.innerWidth > WIDE_WINDOW;
    // On tall windows the camera backs away until the subject fits.
    const away = fixed ? 1 : Math.min(2.2, Math.max(1, 1.2 / box().aspect));
    const [x, y, z] = pos.map((v, i) => look[i] + (v - look[i]) * away);
    const [dx, dy, dz] = [look[0] - x, look[1] - y, look[2] - z];
    camera.x.to = x;
    camera.y.to = y;
    camera.z.to = z;
    camera.yaw.to = Math.atan2(-dx, -dz);
    camera.pitch.to = Math.atan2(dy, Math.hypot(dx, dz));
    camera.shift.to = hasRoomBeside() ? shift : 0;
    camera.dim.to = wide || fixed ? dim : narrowDim;
    camera.tiles.to = place === "quiz-results" ? 1 : 0;
  }

  /** Puts each sign under its button: turns the button's page position into a point in the scene. */
  function placeSigns(): void {
    const { aspect } = box();
    if (place === "sprint") slotBox = box();
    const { width, height } = slotBox;
    for (const { on, hover, slot, springs } of signs) {
      const z = on ? 1.1 : -2.4;
      springs.z.to = z + (hover ? 0.45 : 0);
      springs.lit.to = (on ? 1 : 0) + (hover ? 0.18 : 0);
      springs.turnY.to = (on ? 0 : 0.95) + pointer[0] * 0.22;
      springs.turnX.to = (on ? 0 : 0.2) + pointer[1] * 0.16;
      if (!slot) continue;
      const halfHeight = (SIGN_DISTANCE - z) * TAN;
      springs.x.to = ((slot.x / width) * 2 - 1) * halfHeight * aspect;
      springs.y.to = (1 - (slot.y / height) * 2) * halfHeight;
      springs.scale.to =
        Math.min((slot.h / height) * 0.74, (slot.w / width) * aspect * 0.66) * halfHeight;
    }
  }

  function snapAll(): void {
    for (const spring of Object.values(camera)) spring.snap();
    for (const sign of signs) for (const spring of Object.values(sign.springs)) spring.snap();
  }

  /** Aims everything again, after a change that may touch all of it. */
  function refresh(): void {
    if (!renderer) return;
    aimCamera();
    placeSigns();
    wake();
  }

  /* ---------- Frames ---------- */

  function wake(): void {
    if (renderer && !request && !document.hidden) request = requestAnimationFrame(tick);
  }

  function sleep(): void {
    cancelAnimationFrame(request);
    request = 0;
    lastFrame = 0;
  }

  function stepSprings(dt: number): boolean {
    let moving = false;
    for (const spring of Object.values(camera)) {
      moving = spring.step(dt, spring === camera.travel ? TRAVEL_TIME : CAMERA_TIME) || moving;
    }
    for (const sign of signs) {
      for (const spring of Object.values(sign.springs)) moving = spring.step(dt, SIGN_TIME) || moving;
    }
    return moving;
  }

  /** Lowers the resolution if this machine can't keep up. */
  function checkSpeed(elapsed: number): void {
    slowFrames = elapsed > SLOW_FRAME_MS && elapsed < 200 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
    if (slowFrames > 30 && quality > 0.55) {
      quality -= 0.2;
      slowFrames = 0;
      fitCanvas();
    }
  }

  function tick(now: number): void {
    request = 0;
    if (!renderer) return;
    if (fresh) {
      snapAll();
      fresh = false;
    }
    if (calm?.matches) {
      snapAll();
      burst = null;
      pulse = null;
      lastFrame = 0;
      draw(now);
      return;
    }
    const elapsed = lastFrame ? now - lastFrame : 16;
    const dt = Math.min(0.05, elapsed / 1000);
    lastFrame = now;
    const moving = stepSprings(dt);
    if (burst && now - burst.start >= burst.ms) burst = null;
    if (pulse && now - pulse.start > PULSE_MS) pulse = null;
    const alive = PLACES[place].alive === true && window.scrollY < window.innerHeight;
    if (alive) clock += dt;
    // Before drawing, as resizing the canvas clears it.
    checkSpeed(elapsed);
    draw(now);
    if (moving || burst || pulse || alive) wake();
    else lastFrame = 0;
  }

  function draw(now: number): void {
    const { height, aspect } = box();
    const shift = camera.shift.value;
    // The signs and the tiles scroll with the page; elsewhere the camera only sinks a little.
    const lift = PLACES[place].scrolls ? (window.scrollY * 2) / height : 0;
    let drop = 0;
    if (place === "sprint") drop = (window.scrollY * 2 * SIGN_DISTANCE * TAN) / height;
    else if (!lift) drop = Math.min(1.6, window.scrollY * 0.0012);
    const eye: Vec3 = [
      camera.x.value,
      camera.y.value - drop,
      camera.z.value - camera.travel.value,
    ];
    const view = cameraAt(eye, camera.yaw.value, camera.pitch.value, shift, lift, aspect);
    const glow = pulse ? Math.min(1, 1 - (now - pulse.start) / PULSE_MS) : 0;

    renderer?.draw({
      camera: view,
      aspect,
      shift,
      dim: camera.dim.value,
      alarm: camera.alarm.value,
      clock,
      tilesShown: camera.tiles.value,
      signs: signs.map(({ op, springs }, i) => {
        const t = clock * 0.8 + i * 1.7;
        return {
          op,
          lit: springs.lit.value,
          matrix: modelMatrix(
            [springs.x.value, springs.y.value + Math.sin(t) * 0.045, springs.z.value],
            springs.turnY.value + Math.sin(t * 0.7) * 0.09,
            springs.turnX.value + Math.cos(t * 0.6) * 0.05,
            springs.scale.value * (op === "multiplication" ? 1.12 : 1),
          ),
        };
      }),
      glow,
      heat: Math.max(camera.alarm.value, pulse?.wrong ? glow : 0),
      shards: shardsAt(now, view, aspect),
    });
  }

  function shardsAt(
    now: number,
    { eye, forward, right, up }: ReturnType<typeof cameraAt>,
    aspect: number,
  ): Shards | null {
    if (!burst) return null;
    const { join } = burst;
    const t = Math.min(1, Math.max(0, (now - burst.start) / burst.ms));
    const distance = join ? 9 : 7;
    // With room beside it, a result number stands on the left, away from the subject.
    const offset =
      join && hasRoomBeside()
        ? -(camera.shift.value + 0.55) * distance * TAN * aspect
        : 0;
    const along = (i: 0 | 1 | 2) =>
      eye[i] + forward[i] * distance + right[i] * offset + up[i] * 0.5;
    return {
      at: [along(0), along(1), along(2)],
      spread: join ? Math.pow(1 - t, 2.4) : 1 - Math.pow(1 - t, 2.6),
      size: join ? 1.3 : 1,
      lit: join ? 0.5 : 0.9,
      hot: join ? 0 : 1,
    };
  }

  /* ---------- Start and stop ---------- */

  function start(target: HTMLCanvasElement): void {
    // The class hides the canvas, so it goes before measuring.
    document.body.classList.remove("nogl");
    if (new URLSearchParams(window.location.search).has("nogl")) {
      document.body.classList.add("nogl");
      return;
    }
    try {
      const gl = target.getContext("webgl", {
        alpha: false,
        antialias: true,
        powerPreference: "high-performance",
      });
      if (!gl) throw new Error("no WebGL");
      if (gl.isContextLost()) throw new Error("context lost");
      renderer = createRenderer(target, gl, COLOURS);
    } catch (error) {
      console.warn("3D scene off:", error instanceof Error ? error.message : error);
      document.body.classList.add("nogl");
      return;
    }
    fresh = true;
    fitCanvas();
    renderer.setTiles(tileStates);
    refresh();
  }

  function stop(): void {
    sleep();
    renderer?.dispose();
    renderer = null;
  }

  function mount(target: HTMLCanvasElement): () => void {
    unmount?.();
    const listeners = new AbortController();
    const { signal } = listeners;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    canvas = target;
    calm = motion;

    target.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
        stop();
        document.body.classList.add("nogl");
      },
      { signal },
    );
    target.addEventListener("webglcontextrestored", () => start(target), { signal });
    document.addEventListener(
      "visibilitychange",
      () => (document.hidden ? sleep() : wake()),
      { signal },
    );
    window.addEventListener(
      "resize",
      () => {
        fitCanvas();
        refresh();
      },
      { signal },
    );
    window.addEventListener("scroll", wake, { passive: true, signal });
    window.addEventListener(
      "pointermove",
      (event) => {
        if (place !== "sprint" || motion.matches || event.pointerType !== "mouse") return;
        pointer = [
          (event.clientX / window.innerWidth) * 2 - 1,
          (event.clientY / window.innerHeight) * 2 - 1,
        ];
        if (renderer) placeSigns();
      },
      { passive: true, signal },
    );
    motion.addEventListener(
      "change",
      () => {
        pointer = [0, 0];
        refresh();
      },
      { signal },
    );
    start(target);

    const cleanUp = () => {
      if (unmount !== cleanUp) return;
      unmount = null;
      listeners.abort();
      stop();
      canvas = null;
      calm = null;
      document.body.classList.remove("nogl");
    };
    unmount = cleanUp;
    return cleanUp;
  }

  return {
    /** Starts drawing on `canvas`; returns the clean-up. Without WebGL (or with ?nogl) it puts `nogl` on the body. */
    mount,

    /** Flies the camera to a screen's place. */
    goTo(next: ScenePlace): void {
      // Portals repeat, so whole steps of travel can be dropped unseen.
      if (camera.travel.to) {
        camera.travel.value -= Math.floor(camera.travel.value / PORTAL_STEP) * PORTAL_STEP;
        camera.travel.to = 0;
      }
      place = next;
      pointer = [0, 0];
      camera.alarm.to = 0;
      refresh();
    },

    position(of: ScenePlace): readonly [number, number, number] {
      return PLACES[of].pos;
    },

    signs(updates: readonly SignUpdate[]): void {
      for (const { op, on, hover, slot } of updates) {
        const sign = signs.find((candidate) => candidate.op === op);
        if (!sign) continue;
        if (on !== undefined) sign.on = on;
        if (hover !== undefined) sign.hover = hover;
        if (slot) sign.slot = slot;
      }
      if (updates.some(({ slot }) => slot)) slotBox = box();
      if (!renderer) return;
      placeSigns();
      wake();
    },

    /** An answer: the camera moves one portal deeper; a wrong one also breaks some glass. */
    step(correct: boolean): void {
      if (!renderer) return;
      const start = performance.now();
      camera.travel.to += PORTAL_STEP;
      pulse = { start, wrong: !correct };
      if (!correct) burst = { start, ms: SHATTER_MS, join: false };
      wake();
    },

    /** Glass flies together where a result number appears. */
    assemble(): void {
      if (!renderer) return;
      burst = { start: performance.now(), ms: ASSEMBLE_MS, join: true };
      wake();
    },

    /** The last ten seconds: the corridor and the room heat up. */
    urgent(on: boolean): void {
      camera.alarm.to = on ? 1 : 0;
      wake();
    },

    /** The field's 80 tiles, in question order; shown on the quiz results. */
    tiles(states: readonly TileState[]): void {
      tileStates = states;
      renderer?.setTiles(states);
      wake();
    },
  };
}

export const scene = createScene();
