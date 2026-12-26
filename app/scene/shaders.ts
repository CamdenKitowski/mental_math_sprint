/** GLSL for the scene. Colours are linear light; `tone` brings them to the screen. */

const PRECISION = "precision highp float;\n";

const STUDIO = `
uniform vec3 uHot, uCool, uRoom;
/* a soft rectangular studio light in the direction c */
float light(vec3 rd, vec3 c, vec2 size, float soft) {
  c = normalize(c);
  float k = dot(rd, c);
  if (k <= .001) return 0.;
  vec3 u = normalize(cross(vec3(0., 1., 0.), c)), w = cross(c, u);
  vec2 q = abs(vec2(dot(rd, u), dot(rd, w)) / k) - size;
  return smoothstep(soft, -soft, max(q.x, q.y));
}
vec3 studio(vec3 rd) {
  vec3 c = uRoom * (1. + 4. * smoothstep(-.6, 1., rd.y));
  c += uHot  * 3.4 * light(rd, vec3(-.85, .30, .55), vec2(.32, .75), .06);
  c += uCool * 1.7 * light(rd, vec3(.70, .75, .45), vec2(.55, .32), .08);
  c += uHot  * 1.8 * light(rd, vec3(-.80, .10, -.75), vec2(.10, .95), .05);
  c += uCool * 1.5 * light(rd, vec3(.80, .25, -.70), vec2(.13, .95), .05);
  c += uCool * .35 * light(rd, vec3(.0, 1., -.75), vec2(.95, .16), .10);
  return c;
}
vec3 tone(vec3 c) { c = c / (1. + c * .72); return pow(max(c, 0.), vec3(1. / 2.2)); }
`;

export const ROOM_VS = `attribute vec2 aPos; varying vec2 vUv; void main() { vUv = aPos; gl_Position = vec4(aPos, 1., 1.); }`;

export const ROOM_FS = PRECISION + STUDIO + `
varying vec2 vUv;
uniform vec3 uEye, uR, uU, uF; uniform vec2 uTan; uniform float uShift, uDim, uAlarm;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 rd = normalize(uF + uR * (vUv.x - uShift) * uTan.x + uU * vUv.y * uTan.y);
  vec3 c = uRoom * (1. + 3. * smoothstep(-.3, .6, rd.y));
  /* spill from the two lights, very soft */
  c += uHot  * .022 * pow(max(dot(rd, normalize(vec3(-.62, .22, -.8))), 0.), 9.);
  c += uCool * .018 * pow(max(dot(rd, normalize(vec3(.66, .34, -.8))), 0.), 8.);
  /* floor with a pool of each light */
  if (rd.y < -.004) {
    vec2 p = (uEye + rd * ((-3.1 - uEye.y) / rd.y)).xz;
    float far = exp(-length(p - uEye.xz) * .045);
    float cx = floor(p.x / 26. + .5) * 26.;
    vec2 a = (p - vec2(cx - 4., 0.)) * vec2(.20, .28), b = (p - vec2(cx + 4., -1.)) * vec2(.18, .26);
    c += far * (uHot * .070 * exp(-dot(a, a)) + uCool * .034 * exp(-dot(b, b)));
  }
  c += uHot * uAlarm * .05 * dot(vUv, vUv);
  gl_FragColor = vec4(tone(c * uDim) + (hash(gl_FragCoord.xy) - .5) / 160., 1.);
}`;

const SOLID_HEAD = `
attribute vec3 aPos, aNor; uniform mat4 uVP; varying vec3 vN, vP, vO; varying vec2 vLit; varying float vFill;`;

export const SOLID_VS = SOLID_HEAD + `
attribute vec2 aTile; uniform mat4 uM; uniform vec2 uLit; uniform float uField, uTime, uShow;
void main() {
  vec3 p = aPos; vLit = uLit; vO = aPos; vFill = uField;
  if (uField > .5) {
    vO = vec3(0., -.2, 0.);
    float right = step(.5, aTile.x) * step(aTile.x, 1.5), wrong = step(1.5, aTile.x);
    p.y += (.10 * sin(uTime * .9 + aTile.y) + (right * .20 - wrong * .06)) ;
    /* black glass with lit edges, like the signs, until the tiles show their answers */
    vLit = mix(vec2(mix(.85, .22, smoothstep(.8, 1., aNor.y)), 1.), vec2(right * .8 + wrong * 1., wrong), uShow);
    vFill = uShow;
  }
  vec4 w = uM * vec4(p, 1.);
  vP = w.xyz; vN = mat3(uM[0].xyz, uM[1].xyz, uM[2].xyz) * aNor;
  gl_Position = uVP * w;
}`;

export const SHARD_VS = SOLID_HEAD + `
attribute vec3 aDir, aSpin; uniform vec3 uAt; uniform float uT, uSize; uniform vec2 uLit;
vec3 turn(vec3 v, vec3 k, float a) { float c = cos(a); return v * c + cross(k, v) * sin(a) + k * dot(k, v) * (1. - c); }
void main() {
  float s = length(aSpin), a = uT * s; vec3 k = aSpin / s;
  float shrink = 1. - smoothstep(.55, 1., uT);
  vP = uAt + aDir * uT * uSize + vec3(0., -1.6 * uT * uT, 0.) + turn(aPos, k, a) * shrink;
  vN = turn(aNor, k, a); vLit = uLit; vO = aPos * 2.5; vFill = 1.;
  gl_Position = uVP * vec4(vP, 1.);
}`;

export const BACK_FS = PRECISION + `varying vec3 vN, vP; varying vec2 vLit; void main() { gl_FragColor = vec4(normalize(vN) * .5 + .5, 1.); }`;
/** Two-surface refraction: in through the front, out through the stored back face, split by colour. */
export const GLASS_FS = PRECISION + STUDIO + `
/* 0: black glass lit only at its edges (the signs); 1: lit right through (tiles and shards) */
varying vec3 vN, vP, vO; varying vec2 vLit; varying float vFill;
uniform sampler2D uBack; uniform vec2 uRes; uniform vec3 uEye, uBone; uniform float uDim;
vec3 leave(vec3 r, vec3 nb, float ior) { vec3 o = refract(r, nb, ior); return dot(o, o) < .01 ? reflect(r, nb) : o; }
void main() {
  vec3 n = normalize(vN), v = normalize(vP - uEye);
  if (dot(n, v) > 0.) n = -n;
  float ndv = max(dot(n, -v), 0.), fres = .05 + .95 * pow(1. - ndv, 5.);
  vec3 r = refract(v, n, 1. / 1.48);
  vec4 bk = texture2D(uBack, gl_FragCoord.xy / uRes + n.xy * .012);
  vec3 nb = bk.a > .5 ? -normalize(bk.xyz * 2. - 1.) : n;
  if (dot(nb, r) > 0.) nb = -nb;
  vec3 through = vec3(studio(leave(r, nb, 1.465)).r, studio(leave(r, nb, 1.48)).g, studio(leave(r, nb, 1.495)).b);
  float edge = 1. - ndv;
  vec3 lamp = mix(uBone, uHot, vLit.y);
  vec3 col = through * mix(vec3(mix(.30, .58, vFill)), vec3(.28), edge);     /* smoked glass */
  col += studio(reflect(v, n)) * fres * mix(vec3(1.5), lamp * 1.5 + .35, vLit.x * vLit.y * .8);
  col += uCool * .010 * (1. + n.y);                                             /* body, so the shape reads */
  /* unlit glass: deep blue for signs switched off, grey for questions not reached */
  vec3 unlit = dot(col, vec3(.21, .72, .07)) * mix(vec3(.30, .62, 1.45), vec3(1.), vFill);
  unlit += vec3(.004, .016, .060) * (1. - vFill);
  col = mix(unlit, col, smoothstep(0., .4, vLit.x));
  /* lit glass: a lamp below and behind, brightest in the bevels, with the back edges showing through */
  float sweep = smoothstep(1.1, -1.1, vO.x * .45 + vO.y * .9);
  float inner = bk.a > .5 ? pow(1. - abs(dot(nb, v)), 1.4) : 0.;
  col = mix(col, col * (lamp * .9 + .25), vLit.x * .55);
  col += lamp * vLit.x * (mix(.02, .035, vFill) + mix(.34, .46, vFill) * sweep * sweep + mix(.40, .55, vFill) * inner + 1.15 * pow(edge, 1.5));
  col += (uCool * .5 + uBone * .5) * vLit.x * .9 * pow(max(dot(reflect(v, n), normalize(vec3(.35, .75, .55))), 0.), 40.);
  float fog = smoothstep(18., 46., length(vP - uEye));
  gl_FragColor = vec4(tone(mix(col, uRoom * 1.5, fog) * uDim), 1.);
}`;

export const HALL_VS = `attribute vec3 aPos; attribute float aK; uniform mat4 uVP; uniform vec3 uAt; uniform vec2 uHalf; uniform float uEyeZ; varying float vA;
void main() {
  vec3 w = vec3(sign(aPos.xy) * (uHalf + (abs(aPos.xy) - 1.)), aPos.z - aK * 4.) + uAt;
  float d = uEyeZ - w.z;
  vA = d < 0. ? 0. : exp(-d / 7.5) * smoothstep(0., 2.5, d);
  gl_Position = uVP * vec4(w, 1.);
}`;

export const HALL_FS = PRECISION + `varying float vA; uniform vec3 uCol; void main() { gl_FragColor = vec4(uCol * vA, 1.); }`;
