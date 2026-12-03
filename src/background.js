import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NOISE } from './glsl.js';
import { createNoise2D, createRandom, fbm2, ridged2 } from './noise.js';

// 场景统一的月光方向和地平线颜色，雪山、雪地、松林都用它来打光和做雾
export const MOON_DIR = new THREE.Vector3(-0.5, 0.33, -1).normalize();
const HORIZON = new THREE.Color(0.012, 0.02, 0.034);

const FOG_GLSL = /* glsl */ `
uniform vec3 uHorizon;
uniform float uFogDensity;
vec3 applyFog(vec3 col, vec3 wp) {
  float d = length(wp - cameraPosition);
  float f = 1.0 - exp(-d * uFogDensity);
  // 低处的山谷薄雾
  float mist = exp(-max(wp.y, 0.0) / 45.0) * smoothstep(80.0, 600.0, d) * 0.5;
  return mix(col, uHorizon * 1.1, clamp(f + mist, 0.0, 1.0));
}
`;

// 雪地 / 雪山 / 松林共用的光照：月光 + 天空环境光 + 极光反光 + 树下暖光 + 烟花闪光
const LIGHT_GLSL = /* glsl */ `
uniform vec3 uMoonDir;
uniform float uTreeGlow;
uniform vec3 uGlowColor;
uniform vec3 uFlash;
vec3 shade(vec3 albedo, vec3 N, vec3 wp) {
  float diff = max(dot(N, uMoonDir), 0.0);
  vec3 moon = vec3(0.5, 0.6, 0.9) * diff * 0.2;
  vec3 sky = mix(vec3(0.004, 0.006, 0.013), vec3(0.015, 0.023, 0.046), N.y * 0.5 + 0.5);
  vec3 aurora = vec3(0.006, 0.03, 0.022) * max(N.y, 0.0);
  float r = length(wp.xz);
  vec3 warm = uGlowColor * uTreeGlow * (exp(-r * r / 60.0) * 1.0 + exp(-r * r / 900.0) * 0.08);
  vec3 flash = uFlash * (0.35 + 0.65 * max(N.y, 0.0));
  return albedo * (moon + sky + aurora + warm + flash);
}
`;

const COMMON_UNIFORMS = () => ({
  uHorizon: { value: HORIZON.clone() },
  uFogDensity: { value: 0.0008 },
  uMoonDir: { value: MOON_DIR.clone() },
  uTreeGlow: { value: 0 },
  uGlowColor: { value: new THREE.Color('#ffb35c') },
  uFlash: { value: new THREE.Color(0, 0, 0) },
  uTime: { value: 0 },
  uTreeShadow: { value: 0 },
});

/* ---------------- 夜空：渐变 + 银河 + 月晕 ---------------- */
function createSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uMoonDir: { value: MOON_DIR }, uHorizon: { value: HORIZON }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      ${NOISE}
      uniform vec3 uMoonDir; uniform vec3 uHorizon; uniform float uTime;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 zenith = vec3(0.0006, 0.0012, 0.0045);
        vec3 mid = vec3(0.002, 0.005, 0.014);
        vec3 col = mix(uHorizon, mid, smoothstep(0.0, 0.22, h));
        col = mix(col, zenith, smoothstep(0.18, 0.9, h));
        // 地平线附近极光映出的淡绿色
        col += vec3(0.0, 0.012, 0.01) * exp(-abs(h - 0.08) * 9.0);
        // 银河：沿倾斜大圆的一条噪声光带
        vec3 n = normalize(vec3(0.55, 0.35, 0.75));
        float band = exp(-pow(dot(d, n) / 0.16, 2.0));
        vec2 uv = vec2(atan(d.z, d.x), d.y) * 3.0;
        float cloud = fbm(uv * 2.2) * fbm(uv * 5.0 + 3.0);
        col += vec3(0.02, 0.02, 0.04) * band * cloud * 1.6 * smoothstep(0.02, 0.3, h);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(950, 64, 32), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

/* ---------------- 星星：会闪烁的点 ---------------- */
function createStars(pixelRatio) {
  const rand = createRandom(7);
  const N = 5200;
  const pos = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const phase = new Float32Array(N);
  const tint = new Float32Array(N * 3);
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    // 均匀分布在上半球
    const y = Math.pow(rand(), 0.8) * 0.98 + 0.02;
    const th = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(th) * r * 900, y * 900, Math.sin(th) * r * 900], i * 3);
    const bright = rand();
    size[i] = bright > 0.985 ? 3.2 + rand() * 2.2 : 0.8 + Math.pow(rand(), 3) * 2.0;
    phase[i] = rand() * 100;
    c.setHSL(0.58 + (rand() - 0.5) * 0.18, 0.5, 0.75 + rand() * 0.25);
    tint.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPR: { value: pixelRatio } },
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aPhase; attribute vec3 aTint;
      uniform float uTime; uniform float uPR;
      varying vec3 vColor; varying float vBig;
      void main() {
        float tw = 0.65 + 0.35 * sin(uTime * (1.3 + fract(aPhase) * 2.5) + aPhase);
        float horizonFade = smoothstep(0.0, 0.18, normalize(position).y);
        vColor = aTint * tw * horizonFade * (aSize > 3.0 ? 1.8 : 0.9);
        vBig = step(3.0, aSize);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
        gl_PointSize = aSize * uPR * (vBig > 0.5 ? 3.0 : 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor; varying float vBig;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float d = length(q);
        float core = smoothstep(0.5, 0.0, d);
        float a = vBig > 0.5 ? pow(core, 6.0) + 0.5 * pow(max(0.0, 1.0 - abs(q.x) * 14.0) * max(0.0, 1.0 - abs(q.y) * 2.2), 2.0)
                                + 0.5 * pow(max(0.0, 1.0 - abs(q.y) * 14.0) * max(0.0, 1.0 - abs(q.x) * 2.2), 2.0)
                             : pow(core, 2.2);
        gl_FragColor = vec4(vColor * a, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.renderOrder = -9;
  pts.frustumCulled = false;
  return pts;
}

/* ---------------- 极光：会摆动的光幕 ---------------- */
function createAurora() {
  const group = new THREE.Group();
  const curtains = [
    { z: -760, y: 70, h: 300, len: 1700, amp: 120, seed: 1.3, colA: [0.15, 1.0, 0.55], colB: [0.35, 0.25, 0.95], strength: 1.0, speed: 1.0 },
    { z: -840, y: 110, h: 280, len: 1900, amp: 160, seed: 4.7, colA: [0.1, 0.95, 0.75], colB: [0.85, 0.25, 0.75], strength: 0.65, speed: 0.8 },
    { z: -700, y: 55, h: 200, len: 1200, amp: 80, seed: 8.1, colA: [0.3, 1.0, 0.45], colB: [0.2, 0.6, 1.0], strength: 0.45, speed: 1.3 },
  ];
  const mats = [];
  for (const c of curtains) {
    const geo = new THREE.PlaneGeometry(1, 1, 320, 1);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 }, uLen: { value: c.len }, uH: { value: c.h }, uAmp: { value: c.amp }, uSeed: { value: c.seed },
        uColA: { value: new THREE.Vector3(...c.colA) }, uColB: { value: new THREE.Vector3(...c.colB) },
        uStrength: { value: c.strength }, uSpeed: { value: c.speed },
      },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform float uLen; uniform float uH; uniform float uAmp; uniform float uSeed; uniform float uSpeed;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          float x = (uv.x - 0.5) * uLen;
          float t = uTime * 0.05 * uSpeed;
          // 光幕在纵深方向的弯折，随时间缓慢流动
          float z = sin(x * 0.004 + uSeed + t) * uAmp + sin(x * 0.011 - t * 1.7 + uSeed * 2.0) * uAmp * 0.35;
          vec3 p = vec3(x, uv.y * uH, z);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${NOISE}
        uniform float uTime; uniform float uLen; uniform float uSeed; uniform float uStrength; uniform float uSpeed;
        uniform vec3 uColA; uniform vec3 uColB;
        varying vec2 vUv;
        void main() {
          float t = uTime * uSpeed;
          float x = vUv.x * uLen * 0.01;
          // 竖直的光柱纹理
          float rays = fbm(vec2(x * 1.6 + uSeed, t * 0.04)) * 0.7 + vnoise(vec2(x * 9.0, t * 0.15 + uSeed)) * 0.45;
          rays = pow(clamp(rays, 0.0, 1.0), 2.2) * 2.4;
          // 起伏的下边缘
          float bottom = 0.08 + 0.18 * fbm(vec2(x * 0.5 - t * 0.02, uSeed));
          float y = vUv.y;
          float edge = smoothstep(bottom - 0.02, bottom + 0.04, y);
          float fall = exp(-(y - bottom) * 3.2);
          float pulse = 0.75 + 0.25 * sin(t * 0.3 + x * 0.8 + uSeed);
          float ends = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
          vec3 col = mix(uColA, uColB, smoothstep(0.1, 0.85, y - bottom));
          col += vec3(0.3, 0.5, 0.35) * exp(-(y - bottom) * 22.0) * 0.6;
          float a = edge * fall * rays * pulse * ends * uStrength * 0.2;
          gl_FragColor = vec4(col * a, 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, c.y, c.z);
    mesh.renderOrder = -7;
    mesh.frustumCulled = false;
    group.add(mesh);
    mats.push(mat);
  }
  return { group, mats };
}

/* ---------------- 地形工具 ---------------- */
const nGround = createNoise2D(11);
const nFar = createNoise2D(23);
const nMid = createNoise2D(31);
const nNear = createNoise2D(37);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 雪地高度：树周围平坦，越远越起伏，逐渐过渡成丘陵
export function groundHeight(x, z) {
  const r = Math.hypot(x, z);
  const flat = smooth(16, 150, r);
  const hills = (fbm2(nGround, x * 0.005, z * 0.005, 4) * 0.5 + 0.5) * 30 * flat;
  const drift = fbm2(nGround, x * 0.06 + 50, z * 0.06, 3) * 0.35 * smooth(6, 30, r);
  const mound = 0.55 * Math.exp(-(r * r) / 9) + 0.18 * Math.exp(-(r * r) / 40) + fbm2(nGround, x * 0.4, z * 0.4, 2) * 0.06 * Math.exp(-(r * r) / 30);
  return hills + drift + mound - 0.05;
}

// 带坐标扭曲的山脊噪声：山脊会弯曲、分叉，比直接用山脊噪声更像真实山体
function mountain(noise, x, z, freq, height, sharp) {
  const wx = x + fbm2(noise, x * freq * 0.6 + 7, z * freq * 0.6, 4) * 0.35 / freq;
  const wz = z + fbm2(noise, x * freq * 0.6, z * freq * 0.6 + 13, 4) * 0.35 / freq;
  const r = ridged2(noise, wx * freq, wz * freq, 8);
  const range = 0.45 + 0.55 * (fbm2(noise, x * freq * 0.35 + 3, 0.5, 3) * 0.5 + 0.5);
  return Math.pow(r, sharp) * height * range;
}

function rangeHeight(noise, x, z, zNear, zFar, freq, height, sharp, base) {
  const zt = (-z - zNear) / (zFar - zNear);
  const edge = smooth(0.0, 0.35, zt) * smooth(1.0, 0.85, zt);
  return (mountain(noise, x, z, freq, height, sharp) + base) * edge - 10 * (1 - edge);
}

const farHeight = (x, z) => rangeHeight(nFar, x, z, 1000, 1550, 0.0012, 470, 1.5, 20);
const midHeight = (x, z) => rangeHeight(nMid, x, z, 470, 1000, 0.0019, 270, 1.6, 10);
function nearHeight(x, z) {
  const gap = smooth(60, 260, Math.abs(x)); // 树的正后方略低，让远处雪山露出来
  return rangeHeight(nNear, x, z, 170, 430, 0.005, 85 * (0.4 + 0.6 * gap), 1.8, 4) + 4;
}

function terrainGeometry(w, d, sx, sz, cx, cz, heightFn) {
  const g = new THREE.PlaneGeometry(w, d, sx, sz);
  g.rotateX(-Math.PI / 2);
  g.translate(cx, 0, cz);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightFn(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  g.deleteAttribute('uv');
  return g;
}

/* ---------------- 雪山 ---------------- */
function createMountains(common) {
  const makeMat = ({ snowLine, rock, forest, detail, haze }) => new THREE.ShaderMaterial({
    uniforms: { ...common, uSnowLine: { value: snowLine }, uRock: { value: rock }, uForest: { value: forest }, uDetail: { value: detail }, uHaze: { value: haze } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vW;
      void main() { vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${NOISE}
      ${FOG_GLSL}
      ${LIGHT_GLSL}
      uniform float uSnowLine; uniform vec3 uRock; uniform float uForest; uniform float uDetail; uniform float uHaze;
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 N = normalize(vN);
        // 细节法线：网格分辨率以下的小山脊和冲沟
        vec2 p = vW.xz * uDetail;
        float e = 0.35;
        float h0 = fbm(p), hx = fbm(p + vec2(e, 0.0)), hz = fbm(p + vec2(0.0, e));
        N = normalize(N + vec3(h0 - hx, 0.0, h0 - hz) * 1.4);
        float n = fbm(vW.xz * 0.01);
        // 积雪：平缓处和高处多，陡坡露出岩石；岩石上有横向的层理
        float snow = smoothstep(uSnowLine - 0.1, uSnowLine + 0.1, N.y + (n - 0.5) * 0.3 + vW.y * 0.0006);
        float strata = 0.75 + 0.25 * sin(vW.y * 0.35 + n * 6.0);
        vec3 rock = uRock * (0.65 + 0.6 * h0) * strata;
        vec3 snowCol = vec3(0.78, 0.84, 0.96) * (0.88 + 0.12 * h0);
        vec3 albedo = mix(rock, snowCol, snow);
        float trees = uForest * smoothstep(70.0, 20.0, vW.y) * smoothstep(0.4, 0.7, vnoise(vW.xz * 0.06));
        albedo = mix(albedo, vec3(0.008, 0.016, 0.016), trees * 0.9);
        // 山谷更暗（简单的环境遮蔽）
        float ao = mix(0.55, 1.0, smoothstep(-10.0, 160.0, vW.y));
        vec3 col = shade(albedo, N, vW) * ao;
        col = applyFog(col, vW);
        col = mix(col, uHorizon * 1.1, uHaze);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const far = new THREE.Mesh(terrainGeometry(5200, 600, 900, 110, 0, -1280, farHeight),
    makeMat({ snowLine: 0.4, rock: new THREE.Vector3(0.08, 0.09, 0.12), forest: 0, detail: 0.012, haze: 0.28 }));
  const mid = new THREE.Mesh(terrainGeometry(3400, 560, 800, 130, 0, -735, midHeight),
    makeMat({ snowLine: 0.45, rock: new THREE.Vector3(0.06, 0.065, 0.08), forest: 0.3, detail: 0.02, haze: 0.08 }));
  const near = new THREE.Mesh(terrainGeometry(2200, 300, 520, 90, 0, -300, nearHeight),
    makeMat({ snowLine: 0.6, rock: new THREE.Vector3(0.04, 0.045, 0.05), forest: 1.0, detail: 0.05, haze: 0.0 }));
  return [far, mid, near];
}

/* ---------------- 雪地：带闪烁的冰晶 + 树下暖光 ---------------- */
function createGround(common, forestAO) {
  const geo = terrainGeometry(2200, 900, 440, 200, 0, -300, groundHeight);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...common, uForestAO: { value: forestAO.texture }, uForestMin: { value: forestAO.min }, uForestSize: { value: forestAO.size } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vW;
      void main() { vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${NOISE}
      ${FOG_GLSL}
      ${LIGHT_GLSL}
      uniform float uTime;
      uniform sampler2D uForestAO; uniform vec2 uForestMin; uniform vec2 uForestSize; uniform float uTreeShadow;
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 N = normalize(vN);
        float e = 0.25;
        float h0 = fbm(vW.xz * 0.9);
        float hx = fbm((vW.xz + vec2(e, 0.0)) * 0.9);
        float hz = fbm((vW.xz + vec2(0.0, e)) * 0.9);
        N = normalize(N + vec3(h0 - hx, 0.0, h0 - hz) * 0.45);
        // 风吹出的雪纹
        float rip = sin(dot(vW.xz, vec2(0.55, 0.83)) * 1.7 + fbm(vW.xz * 0.08) * 9.0);
        N = normalize(N + vec3(0.55, 0.0, 0.83) * rip * 0.05 * smoothstep(120.0, 15.0, length(cameraPosition - vW)));
        float big = fbm(vW.xz * 0.015);
        vec3 albedo = vec3(0.78, 0.84, 0.95) * (0.9 + 0.08 * h0 + 0.08 * big);
        vec3 col = shade(albedo, N, vW);
        // 松林的影子与树脚下的环境遮蔽（预先烘焙的贴图）
        vec2 fuv = (vW.xz - uForestMin) / uForestSize;
        float fao = (fuv.x > 0.0 && fuv.x < 1.0 && fuv.y > 0.0 && fuv.y < 1.0) ? texture2D(uForestAO, fuv).r : 0.0;
        col *= 1.0 - fao * 0.75;
        // 圣诞树的投影（成树时才有，颜色较浅）
        vec2 sd = normalize(-uMoonDir.xz);
        float along = dot(vW.xz, sd);
        float side = abs(dot(vW.xz, vec2(-sd.y, sd.x)));
        float width = 5.0 * (1.0 - along / 22.0);
        float treeSh = step(0.0, along) * smoothstep(width, width * 0.35, side) * smoothstep(22.0, 4.0, along);
        col *= 1.0 - treeSh * uTreeShadow;
        // 背光处的雪偏蓝
        col = mix(col, col * vec3(0.8, 0.9, 1.25), (1.0 - max(dot(N, uMoonDir), 0.0)) * 0.35);
        // 冰晶闪光：随视角变化的随机亮点
        vec3 V = normalize(cameraPosition - vW);
        vec2 cell = floor(vW.xz * 7.0);
        float rnd = hash21(cell);
        float glint = step(0.992, rnd) * pow(max(0.0, sin(dot(V, vec3(37.0, 11.0, 23.0)) * 3.0 + rnd * 60.0 + uTime * 0.6)), 24.0);
        float dist = length(cameraPosition - vW);
        col += vec3(0.9, 0.95, 1.0) * glint * smoothstep(90.0, 10.0, dist) * 1.6;
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

/* ---------------- 远处松林 ---------------- */
// 一棵松树：多层带锯齿、末端下垂的枝层，越往上越小
function pineGeometry(rand) {
  const parts = [];
  const TIERS = 8;
  for (let i = 0; i < TIERS; i++) {
    const t = i / TIERS;
    const r = 0.46 * Math.pow(1 - t, 1.1) + 0.04;
    const h = 0.22 + 0.06 * (1 - t);
    const y = 0.12 + t * 0.86;
    const SEG = 18;
    const c = new THREE.ConeGeometry(r, h, SEG, 2, true);
    const p = c.attributes.position;
    const rot = rand() * Math.PI;
    for (let k = 0; k < p.count; k++) {
      const vy = p.getY(k);
      if (vy < h / 2 - 1e-4) {
        const ang = Math.atan2(p.getZ(k), p.getX(k)) + rot;
        // 枝梢参差不齐：伸出的枝梢更长、更低
        const tip = Math.pow(Math.abs(Math.sin(ang * 4.5)), 3);
        const f = 0.7 + 0.45 * tip + (rand() - 0.5) * 0.12;
        const outer = vy < -h / 2 + 1e-4 ? 1 : 0.55;
        p.setX(k, p.getX(k) * (outer === 1 ? f : 0.5 + 0.5 * f));
        p.setZ(k, p.getZ(k) * (outer === 1 ? f : 0.5 + 0.5 * f));
        if (outer === 1) p.setY(k, vy - tip * h * 0.35);
      }
    }
    c.translate(0, y + h / 2, 0);
    c.deleteAttribute('uv');
    c.computeVertexNormals();
    parts.push(c);
  }
  const trunk = new THREE.CylinderGeometry(0.025, 0.035, 0.2, 5, 1, true);
  trunk.translate(0, 0.1, 0);
  trunk.deleteAttribute('uv');
  parts.push(trunk);
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
}

function createForest(common) {
  const rand = createRandom(99);
  const geo = pineGeometry(rand);
  const COUNT = 1100;
  const mat = new THREE.ShaderMaterial({
    uniforms: common,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vW; varying float vH; varying vec2 vSeed;
      void main() {
        vH = position.y;
        vSeed = vec2(fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5), fract(sin(float(gl_InstanceID) * 78.233) * 12543.1));
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${NOISE}
      ${FOG_GLSL}
      ${LIGHT_GLSL}
      varying vec3 vN; varying vec3 vW; varying float vH; varying vec2 vSeed;
      void main() {
        vec3 N = normalize(vN);
        // 积雪只落在枝层朝上的部分，呈斑块状
        float clump = vnoise(vW.xz * 2.5 + vW.y * 1.7);
        float snowy = vSeed.x;
        float snow = smoothstep(0.35, 0.75, N.y + (clump - 0.5) * 0.6) * (0.3 + 0.45 * snowy);
        snow = max(snow, smoothstep(0.22, 0.0, vH) * 0.85); // 树脚被积雪埋住
        vec3 needles = vec3(0.006, 0.02, 0.016) * (0.6 + 0.6 * clump) * (0.75 + 0.5 * vSeed.y);
        vec3 albedo = mix(needles, vec3(0.62, 0.7, 0.84), snow);
        // 树冠内部更暗
        float inner = smoothstep(0.0, 0.6, length(N.xz));
        vec3 col = shade(albedo, N, vW) * (0.6 + 0.4 * inner);
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
  const grove = createNoise2D(5);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let n = 0, guard = 0;
  const trees = [];
  while (n < COUNT && guard++ < 200000) {
    const ang = Math.PI * (0.55 + rand() * 0.9) + Math.PI / 2; // 主要分布在后方和两侧
    const r = 70 + Math.pow(rand(), 0.8) * 340;
    const x = Math.cos(ang) * r * 1.35;
    const z = Math.sin(ang) * r - 10;
    if (z > 8) continue;
    if (Math.abs(x) < 32 && z > -90) continue; // 别挡住圣诞树
    // 成片的树林：噪声决定哪里有林子
    const dense = grove(x * 0.012, z * 0.012) * 0.5 + 0.5;
    if (rand() > Math.pow(dense, 2.2) * 1.6) continue;
    const sc = (3.5 + rand() * 5.5) * (0.8 + r / 320);
    p.set(x, groundHeight(x, z) - sc * 0.05, z);
    trees.push({ x, z, r: sc * 0.42 });
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    s.set(sc * (0.8 + rand() * 0.4), sc, sc * (0.8 + rand() * 0.4));
    m.compose(p, q, s);
    mesh.setMatrixAt(n++, m);
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  return { mesh, ao: bakeForestAO(trees) };
}

// 把每棵树脚下的环境遮蔽和背向月亮的投影画进一张贴图，雪地着色时采样
function bakeForestAO(trees) {
  const W = 1024, H = 512;
  const min = new THREE.Vector2(-700, -560), size = new THREE.Vector2(1400, 580);
  const data = new Float32Array(W * H);
  const shadowDir = new THREE.Vector2(-MOON_DIR.x, -MOON_DIR.z).normalize();
  const shadowLen = 1 / Math.tan(Math.asin(MOON_DIR.y)); // 影长 / 树高
  const splat = (cx, cz, rad, amt, sx = 1, sz = 1, ang = 0) => {
    const px = ((cx - min.x) / size.x) * W, pz = ((cz - min.y) / size.y) * H;
    const rp = (rad / size.x) * W * Math.max(sx, sz) * 2.2;
    const c = Math.cos(ang), sn = Math.sin(ang);
    for (let y = Math.max(0, Math.floor(pz - rp)); y < Math.min(H, Math.ceil(pz + rp)); y++) {
      for (let x = Math.max(0, Math.floor(px - rp)); x < Math.min(W, Math.ceil(px + rp)); x++) {
        const dx = ((x - px) / W) * size.x, dz = ((y - pz) / H) * size.y;
        const u = (dx * c + dz * sn) / sx, v = (-dx * sn + dz * c) / sz;
        const d2 = (u * u + v * v) / (rad * rad);
        if (d2 < 4) data[y * W + x] += amt * Math.exp(-d2 * 1.6);
      }
    }
  };
  const ang = Math.atan2(shadowDir.y, shadowDir.x);
  for (const t of trees) {
    splat(t.x, t.z, t.r * 1.1, 0.55);                                             // 树脚的环境遮蔽
    const L = t.r * 2.4 * shadowLen * 0.5;
    splat(t.x + shadowDir.x * L, t.z + shadowDir.y * L, t.r, 0.32, L / t.r, 0.9, ang); // 拉长的投影
  }
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { const v = Math.min(1, data[i]) * 255; img[i * 4] = v; img[i * 4 + 3] = 255; }
  const texture = new THREE.DataTexture(img, W, H, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, min, size };
}

export function createBackground(scene, { pixelRatio }) {
  const common = COMMON_UNIFORMS();
  const sky = createSky();
  const stars = createStars(pixelRatio);
  const aurora = createAurora();
  const mountains = createMountains(common);
  const forest = createForest(common);
  const ground = createGround(common, forest.ao);
  scene.add(sky, stars, aurora.group, ...mountains, ground, forest.mesh);

  return {
    uniforms: common,
    update(time, camera) {
      common.uTime.value = time;
      sky.position.copy(camera.position);
      stars.position.copy(camera.position);
      stars.material.uniforms.uTime.value = time;
      for (const m of aurora.mats) m.uniforms.uTime.value = time;
    },
  };
}
