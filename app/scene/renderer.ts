import type { Operation } from "../game-domain";
import { modelMatrix, TAN, type Camera } from "./camera";
import { fieldMesh, hallMesh, shardMesh, SIGN_MESHES, TILE_COUNT, type SolidMesh } from "./geometry";
import { FIELD_X, type Vec3 } from "./places";
import {
  BACK_FS,
  GLASS_FS,
  HALL_FS,
  HALL_VS,
  ROOM_FS,
  ROOM_VS,
  SHARD_VS,
  SOLID_VS,
} from "./shaders";

const MAX_PIXELS = 3.2e6;
/** The corridor's first portal, and the distance from one to the next. */
const FIRST_PORTAL_Z = -9;
export const PORTAL_STEP = 4;

export interface SceneColours {
  hot: Vec3;
  cool: Vec3;
  bone: Vec3;
  room: Vec3;
}

export interface Shards {
  at: Vec3;
  /** 0: whole, 1: gone. */
  spread: number;
  size: number;
  lit: number;
  /** 1: glows in the hot colour, 0: pale. */
  hot: number;
}

/** Everything one picture needs. */
export interface Frame {
  camera: Camera;
  aspect: number;
  shift: number;
  dim: number;
  alarm: number;
  /** Seconds of idle motion. */
  clock: number;
  /** How far the tiles show their states, 0 to 1. */
  tilesShown: number;
  signs: readonly { op: Operation; matrix: number[]; lit: number }[];
  /** The corridor's flash after an answer, and how hot its colour is. */
  glow: number;
  heat: number;
  shards: Shards | null;
}

interface Program {
  program: WebGLProgram;
  /** Uniforms and attributes the compiler dropped are missing. */
  uniforms: Partial<Record<string, WebGLUniformLocation>>;
  attributes: Partial<Record<string, number>>;
}

interface Solid {
  pos: WebGLBuffer;
  nor: WebGLBuffer;
  idx: WebGLBuffer;
  count: number;
}

export interface Renderer {
  /** Fits the canvas to its box; `quality` scales the resolution. */
  resize(width: number, height: number, quality: number): void;
  setTiles(states: readonly number[]): void;
  draw(frame: Frame): void;
  dispose(): void;
}

/** Throws if a shader does not compile. */
export function createRenderer(
  canvas: HTMLCanvasElement,
  gl: WebGLRenderingContext,
  colours: SceneColours,
): Renderer {
  const cleanups: (() => void)[] = [];
  const dispose = () => cleanups.splice(0).forEach((cleanup) => cleanup());

  function createProgram(vertexSource: string, fragmentSource: string): Program {
    const program = gl.createProgram();
    cleanups.push(() => gl.deleteProgram(program));
    const sources = [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ] as const;
    for (const [type, source] of sources) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("no shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      // Only marked for deletion: it lives as long as the program.
      gl.deleteShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(shader) ?? "shader failed");
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getProgramInfoLog(program) ?? "program failed");
    }
    const uniforms: Program["uniforms"] = {};
    const attributes: Program["attributes"] = {};
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number; i--; ) {
      const name = gl.getActiveUniform(program, i)?.name;
      if (name) uniforms[name] = gl.getUniformLocation(program, name) ?? undefined;
    }
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES) as number; i--; ) {
      const name = gl.getActiveAttrib(program, i)?.name;
      if (name) attributes[name] = gl.getAttribLocation(program, name);
    }
    return { program, uniforms, attributes };
  }

  function createBuffer(data: BufferSource, target: number = gl.ARRAY_BUFFER): WebGLBuffer {
    const buffer = gl.createBuffer();
    cleanups.push(() => gl.deleteBuffer(buffer));
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return buffer;
  }
  const floats = (values: number[]) => createBuffer(new Float32Array(values));
  const createSolid = (mesh: SolidMesh): Solid => ({
    pos: floats(mesh.pos),
    nor: floats(mesh.nor),
    idx: createBuffer(new Uint16Array(mesh.idx), gl.ELEMENT_ARRAY_BUFFER),
    count: mesh.idx.length,
  });

  function createPrograms() {
    return {
      room: createProgram(ROOM_VS, ROOM_FS),
      glass: createProgram(SOLID_VS, GLASS_FS),
      back: createProgram(SOLID_VS, BACK_FS),
      shard: createProgram(SHARD_VS, GLASS_FS),
      hall: createProgram(HALL_VS, HALL_FS),
    };
  }
  let programs: ReturnType<typeof createPrograms>;
  try {
    programs = createPrograms();
  } catch (error) {
    dispose();
    throw error;
  }

  const roomTriangle = floats([-1, -1, 3, -1, -1, 3]);
  const signSolids: Record<Operation, Solid> = {
    addition: createSolid(SIGN_MESHES.addition()),
    subtraction: createSolid(SIGN_MESHES.subtraction()),
    multiplication: createSolid(SIGN_MESHES.multiplication()),
    division: createSolid(SIGN_MESHES.division()),
  };
  const fieldData = fieldMesh();
  const field = createSolid(fieldData);
  const fieldTiles = createBuffer(fieldData.tile);
  const fieldMatrix = modelMatrix([FIELD_X, -1.9, 0], 0, 0, 1);
  const shardData = shardMesh();
  const shard = {
    pos: floats(shardData.pos),
    nor: floats(shardData.nor),
    dir: floats(shardData.dir),
    spin: floats(shardData.spin),
    count: shardData.pos.length / 3,
  };
  const hallData = hallMesh();
  const hall = {
    pos: floats(hallData.pos),
    portal: floats(hallData.portal),
    count: hallData.portal.length,
  };

  /** The back faces of the glass, at half size, for the refraction. */
  const backTexture = gl.createTexture();
  const backDepth = gl.createRenderbuffer();
  const backBuffer = gl.createFramebuffer();
  cleanups.push(() => {
    gl.deleteFramebuffer(backBuffer);
    gl.deleteRenderbuffer(backDepth);
    gl.deleteTexture(backTexture);
  });
  gl.bindTexture(gl.TEXTURE_2D, backTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  let width = 0;
  let height = 0;
  let backWidth = 0;
  let backHeight = 0;

  function resize(boxWidth: number, boxHeight: number, quality: number): void {
    let density = Math.min(window.devicePixelRatio || 1, 1.5) * quality;
    density *= Math.min(1, Math.sqrt(MAX_PIXELS / (boxWidth * boxHeight * density * density)));
    const w = Math.max(2, Math.round(boxWidth * density));
    const h = Math.max(2, Math.round(boxHeight * density));
    if (w === width && h === height) return;
    width = canvas.width = w;
    height = canvas.height = h;
    backWidth = Math.ceil(w / 2);
    backHeight = Math.ceil(h / 2);
    gl.bindTexture(gl.TEXTURE_2D, backTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, backWidth, backHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, backDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, backWidth, backHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, backTexture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, backDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function setTiles(states: readonly number[]): void {
    const { tile, verticesPerTile } = fieldData;
    for (let q = 0; q < TILE_COUNT; q++) {
      for (let i = 0; i < verticesPerTile; i++) tile[(q * verticesPerTile + i) * 2] = states[q] ?? 0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, fieldTiles);
    gl.bufferData(gl.ARRAY_BUFFER, tile, gl.STATIC_DRAW);
  }

  /* ---------- Drawing ---------- */

  function activate({ program, uniforms }: Program): Program["uniforms"] {
    for (let i = 0; i < 4; i++) gl.disableVertexAttribArray(i);
    gl.useProgram(program);
    return uniforms;
  }

  function attribute(location: number | undefined, buffer: WebGLBuffer, size: number): void {
    if (location === undefined) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  }

  // WebGL ignores a null location, which stands for a uniform the compiler dropped.
  const at = (uniforms: Program["uniforms"], name: string) => uniforms[name] ?? null;

  function setStudio(u: Program["uniforms"]): void {
    gl.uniform3fv(at(u, "uHot"), colours.hot);
    gl.uniform3fv(at(u, "uCool"), colours.cool);
    gl.uniform3fv(at(u, "uRoom"), colours.room);
  }

  function setGlass(u: Program["uniforms"], { camera, dim }: Frame): void {
    setStudio(u);
    gl.uniform3fv(at(u, "uEye"), camera.eye);
    gl.uniform3fv(at(u, "uBone"), colours.bone);
    gl.uniform1f(at(u, "uDim"), dim);
    gl.uniform2f(at(u, "uRes"), width, height);
    gl.uniform1i(at(u, "uBack"), 0);
  }

  /** The signs and the field, whichever are near; once for their back faces and once as glass. */
  function drawSolids(program: Program, frame: Frame): void {
    const { attributes } = program;
    const { camera } = frame;
    const u = activate(program);
    gl.uniformMatrix4fv(at(u, "uVP"), false, camera.viewProjection);
    if (program === programs.glass) setGlass(u, frame);
    gl.uniform1f(at(u, "uTime"), frame.clock);
    gl.uniform1f(at(u, "uShow"), frame.tilesShown);

    const drawSolid = (solid: Solid, matrix: number[], lit: number) => {
      attribute(attributes.aPos, solid.pos, 3);
      attribute(attributes.aNor, solid.nor, 3);
      const isField = solid === field;
      if (isField) {
        attribute(attributes.aTile, fieldTiles, 2);
      } else if (attributes.aTile !== undefined) {
        gl.disableVertexAttribArray(attributes.aTile);
        gl.vertexAttrib2f(attributes.aTile, 0, 0);
      }
      gl.uniformMatrix4fv(at(u, "uM"), false, matrix);
      gl.uniform2f(at(u, "uLit"), lit, 1);
      gl.uniform1f(at(u, "uField"), isField ? 1 : 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, solid.idx);
      gl.drawElements(gl.TRIANGLES, solid.count, gl.UNSIGNED_SHORT, 0);
    };
    if (camera.eye[0] < 20) {
      for (const { op, matrix, lit } of frame.signs) drawSolid(signSolids[op], matrix, lit);
    }
    if (camera.eye[0] > 10) drawSolid(field, fieldMatrix, 0);
  }

  function drawRoom({ camera, aspect, shift, dim, alarm }: Frame): void {
    const u = activate(programs.room);
    setStudio(u);
    attribute(programs.room.attributes.aPos, roomTriangle, 2);
    gl.uniform3fv(at(u, "uEye"), camera.eye);
    gl.uniform3fv(at(u, "uR"), camera.right);
    gl.uniform3fv(at(u, "uU"), camera.up);
    gl.uniform3fv(at(u, "uF"), camera.forward);
    gl.uniform2f(at(u, "uTan"), TAN * aspect, TAN);
    gl.uniform1f(at(u, "uShift"), shift);
    gl.uniform1f(at(u, "uDim"), dim);
    gl.uniform1f(at(u, "uAlarm"), alarm);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawHall({ camera, aspect, dim, glow, heat }: Frame): void {
    const u = activate(programs.hall);
    const [eyeX, , eyeZ] = camera.eye;
    // The same few portals are reused: they always start at the next one ahead.
    const passed = Math.max(0, Math.ceil((FIRST_PORTAL_Z - eyeZ) / PORTAL_STEP));
    const power = 0.34 * dim * (1 + glow * 1.1);
    const [r, g, b] = colours.bone.map((pale, i) => (pale + (colours.hot[i] * 1.6 - pale) * heat) * power);
    attribute(programs.hall.attributes.aPos, hall.pos, 3);
    attribute(programs.hall.attributes.aK, hall.portal, 1);
    gl.uniformMatrix4fv(at(u, "uVP"), false, camera.viewProjection);
    gl.uniform3f(at(u, "uAt"), eyeX < FIELD_X / 2 ? 0 : FIELD_X, 0, FIRST_PORTAL_Z - passed * PORTAL_STEP);
    gl.uniform2f(at(u, "uHalf"), 2.15 * Math.max(0.62, aspect), 2.05);
    gl.uniform1f(at(u, "uEyeZ"), eyeZ);
    gl.uniform3f(at(u, "uCol"), r, g, b);
    gl.drawArrays(gl.TRIANGLES, 0, hall.count);
  }

  function drawShards(frame: Frame, shards: Shards): void {
    const { attributes } = programs.shard;
    const u = activate(programs.shard);
    setGlass(u, frame);
    attribute(attributes.aPos, shard.pos, 3);
    attribute(attributes.aNor, shard.nor, 3);
    attribute(attributes.aDir, shard.dir, 3);
    attribute(attributes.aSpin, shard.spin, 3);
    gl.uniformMatrix4fv(at(u, "uVP"), false, frame.camera.viewProjection);
    gl.uniform3fv(at(u, "uAt"), shards.at);
    gl.uniform1f(at(u, "uT"), shards.spread);
    gl.uniform1f(at(u, "uSize"), shards.size);
    gl.uniform2f(at(u, "uLit"), shards.lit, shards.hot);
    gl.drawArrays(gl.TRIANGLES, 0, shard.count);
  }

  function draw(frame: Frame): void {
    // 1. Back faces of the glass, off screen.
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backBuffer);
    gl.viewport(0, 0, backWidth, backHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.cullFace(gl.FRONT);
    drawSolids(programs.back, frame);

    // 2. The room.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    drawRoom(frame);

    // 3. The corridor, added as light.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawHall(frame);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);

    // 4. The glass.
    gl.bindTexture(gl.TEXTURE_2D, backTexture);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    drawSolids(programs.glass, frame);

    // 5. Shards, seen from both sides.
    if (frame.shards) {
      gl.disable(gl.CULL_FACE);
      drawShards(frame, frame.shards);
    }
  }

  return { resize, setTiles, draw, dispose };
}
