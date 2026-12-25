import type { Operation } from "../game-domain";

type Point = readonly [number, number];

/** A point on an outline and the direction it faces. */
interface Edge {
  p: Point;
  n: Point;
}

/** A closed outline, counter-clockwise, and the point its flat faces fan out from. */
interface Outline {
  ring: Edge[];
  mid: Point;
}

export interface SolidMesh {
  pos: number[];
  nor: number[];
  idx: number[];
}

export const TILE_COUNT = 80;

/* ---------- Outlines ---------- */

const CORNER_STEPS = 5;

function unit(from: Point, to: Point): Point {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

/** Rounds the corners of a counter-clockwise polygon with right angles. */
function roundPolygon(points: readonly Point[], radii: readonly number[]): Edge[] {
  const ring: Edge[] = [];
  points.forEach((corner, i) => {
    const before = points[(i + points.length - 1) % points.length];
    const after = points[(i + 1) % points.length];
    const r = radii[i % radii.length];
    const d1 = unit(before, corner);
    const d2 = unit(corner, after);
    const n1: Point = [d1[1], -d1[0]];
    const n2: Point = [d2[1], -d2[0]];
    const side = d1[0] * d2[1] - d1[1] * d2[0] > 0 ? 1 : -1;
    const centre: Point = [
      corner[0] - d1[0] * r - n1[0] * r * side,
      corner[1] - d1[1] * r - n1[1] * r * side,
    ];
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const t = ((k / CORNER_STEPS) * Math.PI) / 2;
      const n: Point = [
        n1[0] * Math.cos(t) + n2[0] * Math.sin(t),
        n1[1] * Math.cos(t) + n2[1] * Math.sin(t),
      ];
      ring.push({ p: [centre[0] + n[0] * r * side, centre[1] + n[1] * r * side], n });
    }
  });
  return ring;
}

/** `w` and `h` are half sizes. */
function rectangle(w: number, h: number, r: number): Outline {
  return { ring: roundPolygon([[-w, -h], [w, -h], [w, h], [-w, h]], [r]), mid: [0, 0] };
}

function disc(r: number, y: number): Outline {
  const ring = Array.from({ length: 36 }, (_, i): Edge => {
    const t = (i / 36) * Math.PI * 2;
    const n: Point = [Math.cos(t), Math.sin(t)];
    return { p: [n[0] * r, y + n[1] * r], n };
  });
  return { ring, mid: [0, y] };
}

/** `a` is half the width of an arm. */
function cross(a: number, r: number, turn: number): Outline {
  const inner = 0.12;
  const ring = roundPolygon(
    [[a, a], [a, 1], [-a, 1], [-a, a], [-1, a], [-1, -a], [-a, -a], [-a, -1], [a, -1], [a, -a], [1, -a], [1, a]],
    [inner, r, r],
  );
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const rotate = ([x, y]: Point): Point => [x * c - y * s, x * s + y * c];
  return { ring: ring.map(({ p, n }) => ({ p: rotate(p), n: rotate(n) })), mid: [0, 0] };
}

/* ---------- Solids ---------- */

/** Extrudes outlines to `half` on each side of z 0, with a round bevel. */
function extrude(parts: readonly Outline[], half: number, bevel: number, bevelSteps = 6): SolidMesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (const { ring, mid } of parts) {
    const base = pos.length / 3;
    const m = ring.length;
    /** Angle around the bevel, and which side of z 0. */
    const rows: [number, number][] = [];
    for (let k = bevelSteps; k >= 0; k--) rows.push([((k / bevelSteps) * Math.PI) / 2, -1]);
    for (let k = 0; k <= bevelSteps; k++) rows.push([((k / bevelSteps) * Math.PI) / 2, 1]);

    for (const [angle, side] of rows) {
      const inset = bevel * (1 - Math.cos(angle));
      const z = side * (half - bevel + bevel * Math.sin(angle));
      for (const { p, n } of ring) {
        pos.push(p[0] - n[0] * inset, p[1] - n[1] * inset, z);
        nor.push(n[0] * Math.cos(angle), n[1] * Math.cos(angle), side * Math.sin(angle));
      }
    }
    for (let j = 0; j < rows.length - 1; j++) {
      for (let i = 0; i < m; i++) {
        const next = (i + 1) % m;
        const a = base + j * m + i;
        const b = base + j * m + next;
        idx.push(a, b, b + m, a, b + m, a + m);
      }
    }

    const back = pos.length / 3;
    const front = back + 1;
    const last = base + (rows.length - 1) * m;
    pos.push(...mid, -half, ...mid, half);
    nor.push(0, 0, -1, 0, 0, 1);
    for (let i = 0; i < m; i++) {
      const next = (i + 1) % m;
      idx.push(back, base + next, base + i, front, last + i, last + next);
    }
  }
  return { pos, nor, idx };
}

const sign = (...parts: Outline[]) => extrude(parts, 0.36, 0.14);

export const SIGN_MESHES: Readonly<Record<Operation, () => SolidMesh>> = {
  addition: () => sign(cross(0.33, 0.15, 0)),
  subtraction: () => sign(rectangle(1, 0.33, 0.15)),
  multiplication: () => sign(cross(0.33, 0.15, Math.PI / 4)),
  division: () => sign(rectangle(1, 0.23, 0.15), disc(0.29, 0.72), disc(0.29, -0.72)),
};

export interface FieldMesh extends SolidMesh {
  /** Per vertex: the tile's state and the phase of its slow bobbing. */
  tile: Float32Array<ArrayBuffer>;
  verticesPerTile: number;
}

/** 8 rows of 10 tiles: ten questions a minute. */
export function fieldMesh(): FieldMesh {
  const one = extrude([rectangle(0.33, 0.33, 0.07)], 0.15, 0.06, 3);
  const verticesPerTile = one.pos.length / 3;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const tile: number[] = [];
  for (let q = 0; q < TILE_COUNT; q++) {
    const x = ((q % 10) - 4.5) * 0.8;
    const z = (Math.floor(q / 10) - 3.5) * 0.8;
    const base = pos.length / 3;
    // Laid flat: the outline's y becomes depth.
    for (let i = 0; i < verticesPerTile * 3; i += 3) {
      pos.push(one.pos[i] + x, one.pos[i + 2], -one.pos[i + 1] + z);
      nor.push(one.nor[i], one.nor[i + 2], -one.nor[i + 1]);
      tile.push(0, x * 0.7 + z * 0.9);
    }
    for (const i of one.idx) idx.push(i + base);
  }
  return { pos, nor, idx, tile: new Float32Array(tile), verticesPerTile };
}

/* ---------- Shards ---------- */

const SHARD_COUNT = 64;

export interface ShardMesh {
  pos: number[];
  nor: number[];
  /** Flight direction and spin axis (its length is the speed), the same for a whole shard. */
  dir: number[];
  spin: number[];
}

/** Thin triangular splinters. Seeded, so every burst is the same. */
export function shardMesh(): ShardMesh {
  const mesh: ShardMesh = { pos: [], nor: [], dir: [], spin: [] };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  for (let i = 0; i < SHARD_COUNT; i++) {
    const start = random() * 6.28;
    const triangle = [0, 1, 2].map((k): Point => {
      const a = start + k * 2.09 + random() * 0.7;
      const r = 0.08 + random() * random() * 0.42;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    const h = 0.025 + random() * 0.03;
    const heading = random() * 6.28;
    const speed = 2.4 + random() * 4.2;
    const dir = [Math.cos(heading) * speed, Math.sin(heading) * speed * 0.7, (random() - 0.25) * 4];
    const spin = [random() - 0.5, random() - 0.5, random() - 0.5].map((v) => v * 12 + 0.5);

    const face = (...corners: number[][]) => {
      const [p, q, r] = corners;
      const u = q.map((v, k) => v - p[k]);
      const v = r.map((w, k) => w - p[k]);
      const normal = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const length = Math.hypot(...normal) || 1;
      for (const corner of corners) {
        mesh.pos.push(...corner);
        mesh.nor.push(...normal.map((n) => n / length));
        mesh.dir.push(...dir);
        mesh.spin.push(...spin);
      }
    };
    const front = triangle.map((p) => [...p, h]);
    const back = triangle.map((p) => [...p, -h]);
    face(front[0], front[1], front[2]);
    face(back[0], back[2], back[1]);
    for (let k = 0; k < 3; k++) {
      const next = (k + 1) % 3;
      face(back[k], back[next], front[next]);
      face(back[k], front[next], front[k]);
    }
  }
  return mesh;
}

/* ---------- Corridor ---------- */

const PORTAL_COUNT = 14;

export interface HallMesh {
  pos: number[];
  /** Per vertex: which portal it belongs to. */
  portal: number[];
}

/** Thin square portals; the shader sets their size and spacing. */
export function hallMesh(): HallMesh {
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const width = 1.035;
  const depth = -0.22;
  const pos: number[] = [];
  const portal: number[] = [];
  for (let i = 0; i < PORTAL_COUNT; i++) {
    corners.forEach(([ax, ay], side) => {
      const [bx, by] = corners[(side + 1) % 4];
      const vertex = (x: number, y: number, z: number) => {
        pos.push(x, y, z);
        portal.push(i);
      };
      // The face towards the viewer, then the inner side.
      vertex(ax, ay, 0);
      vertex(ax * width, ay * width, 0);
      vertex(bx * width, by * width, 0);
      vertex(ax, ay, 0);
      vertex(bx * width, by * width, 0);
      vertex(bx, by, 0);
      vertex(ax, ay, 0);
      vertex(ax, ay, depth);
      vertex(bx, by, depth);
      vertex(ax, ay, 0);
      vertex(bx, by, depth);
      vertex(bx, by, 0);
    });
  }
  return { pos, portal };
}
