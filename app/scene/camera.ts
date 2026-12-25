import type { Vec3 } from "./places";

/** Tangent of half the vertical field of view (32°). */
export const TAN = Math.tan((16 * Math.PI) / 180);
const NEAR = 0.1;
const FAR = 90;

export interface Camera {
  eye: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  /** Projection × view, column-major. */
  viewProjection: number[];
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** `shift` and `lift` move the picture without turning the camera: -1 left or down, 1 right or up. */
export function cameraAt(
  eye: Vec3,
  yaw: number,
  pitch: number,
  shift: number,
  lift: number,
  aspect: number,
): Camera {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const f: Vec3 = [-sy * cp, sp, -cy * cp];
  const r: Vec3 = [cy, 0, -sy];
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];

  const scaleX = 1 / (TAN * aspect);
  const scaleY = 1 / TAN;
  const a = (FAR + NEAR) / (NEAR - FAR);
  const b = (2 * FAR * NEAR) / (NEAR - FAR);
  const depth = dot(f, eye);
  const viewProjection: number[] = [];
  for (let c = 0; c < 3; c++) {
    viewProjection.push(scaleX * r[c] + shift * f[c], scaleY * u[c] + lift * f[c], -a * f[c], f[c]);
  }
  viewProjection.push(
    -scaleX * dot(r, eye) - shift * depth,
    -scaleY * dot(u, eye) - lift * depth,
    a * depth + b,
    -depth,
  );
  return { eye, forward: f, right: r, up: u, viewProjection };
}

/** Column-major matrix: scale, turn about x, turn about y, move. */
export function modelMatrix([x, y, z]: Vec3, turnY: number, turnX: number, scale: number): number[] {
  const a = Math.cos(turnY);
  const b = Math.sin(turnY);
  const c = Math.cos(turnX);
  const d = Math.sin(turnX);
  const s = scale;
  return [a * s, 0, -b * s, 0, b * d * s, c * s, a * d * s, 0, b * c * s, -d * s, a * c * s, 0, x, y, z, 1];
}
