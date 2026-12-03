import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRandom } from './noise.js';
import { groundHeight } from './background.js';

// 树的尺寸（世界单位）
export const TREE = { bottom: 1.15, top: 13.2, radius: 5.4, starY: 13.95 };
const TIERS = 7;
// 树冠边缘柔化（试验）：枝条长短参差 + 轮廓外侧零星针叶。效果不好时改成 false 即可关闭
const SOFT_EDGE = true;

// 树冠半径包络：整体是圆锥，每一层枝条下沿更宽，形成层层叠叠的轮廓
export function envelope(t) {
  const u = (t * TIERS) % 1;
  const tier = 0.8 + 0.2 * (1 - u);
  return TREE.radius * Math.pow(1 - t, 0.92) * tier + 0.12;
}

// 聚合/散开的形变：与 GLSL 版本保持一致，CPU 端给挂饰等实例用。
// 所有元素同时移动；形变只取决于 uForm，所以散开时会沿聚合时的同一条螺旋路径原路返回。
// 散开后的整体转动由外层 group 的旋转负责（绕竖直轴的刚体旋转）
const MORPH_GLSL = /* glsl */ `
uniform float uForm;
uniform float uTime;
attribute vec3 aScatter;
attribute float aDelay;
varying float vE;
vec3 morph(vec3 tp, vec3 sp, float seed) {
  float e = uForm * uForm * (3.0 - 2.0 * uForm);
  vE = e;
  float rT = length(tp.xz); float aT = atan(tp.z, tp.x);
  float rS = length(sp.xz); float aS = atan(sp.z, sp.x);
  float d = mod(aT - aS + 3.14159265, 6.2831853) - 3.14159265;
  float a = aS + d * e + (1.0 - e) * e * 2.4;
  float r = mix(rS, rT, e);
  // 散开时缓缓上下浮动
  float bob = sin(uTime * 0.45 + seed * 20.0) * 0.5 * (1.0 - e);
  float y = mix(sp.y, tp.y, e) + sin(e * 3.14159) * 0.6 + bob;
  vec3 p3 = vec3(cos(a) * r, y, sin(a) * r);
  // 成型后随风轻轻摆动，越高摆动越明显
  float sway = e * (tp.y / 13.0) * 0.035;
  p3.x += sin(uTime * 1.1 + tp.y * 0.5 + rT) * sway;
  p3.z += cos(uTime * 0.9 + tp.y * 0.4) * sway;
  return p3;
}
`;

function morphCPU(out, tp, sp, seed, form, time) {
  const e = form * form * (3 - 2 * form);
  const rT = Math.hypot(tp.x, tp.z), aT = Math.atan2(tp.z, tp.x);
  const rS = Math.hypot(sp.x, sp.z), aS = Math.atan2(sp.z, sp.x);
  let d = aT - aS + Math.PI;
  d = d - Math.floor(d / (Math.PI * 2)) * Math.PI * 2 - Math.PI;
  const a = aS + d * e + (1 - e) * e * 2.4;
  const r = rS + (rT - rS) * e;
  const bob = Math.sin(time * 0.45 + seed * 20) * 0.5 * (1 - e);
  const y = sp.y + (tp.y - sp.y) * e + Math.sin(e * Math.PI) * 0.6 + bob;
  out.set(Math.cos(a) * r, y, Math.sin(a) * r);
  return e;
}

// 散开的位置：一团没有明显边界的立体星云，铺满整个画面。
// 一部分聚在树心附近，其余向四周（包括镜头方向）稀疏地延伸出去。
// maxR 用来限制挂饰、礼物这类实体，避免它们转到镜头跟前
function scatterPoint(rand, out, maxR = 28) {
  const u = rand() * 2 - 1, th = rand() * Math.PI * 2, k = Math.sqrt(1 - u * u);
  let rad;
  if (rand() < 0.22) rad = 1.5 + 9 * Math.pow(rand(), 0.8);
  else rad = 6 + (maxR - 6) * Math.pow(rand(), 0.72);
  rad = Math.min(rad, maxR);
  const x = Math.cos(th) * k * rad;
  const z = Math.sin(th) * k * rad;
  let y = 7.5 + u * rad * 0.7;
  // 实体装饰不能钻进雪地里；粒子则允许延伸到地面以下，由地面自然遮挡，看不出底部边界
  if (maxR < 30 && y < 0.8) y = 0.8 + Math.abs(y) * 0.3;
  return out.set(x, y, z);
}

/* ---------- 枝条与针叶粒子 ---------- */
function buildBranches(rand) {
  const branches = [];
  const WHORLS = 46;
  for (let w = 0; w < WHORLS; w++) {
    const t = (w + rand() * 0.6) / WHORLS;
    const y = TREE.bottom + t * (TREE.top - TREE.bottom);
    const R = envelope(t);
    const nb = Math.round(5 + 11 * (1 - t));
    const off = rand() * Math.PI * 2;
    for (let b = 0; b < nb; b++) {
      const ang = off + (b / nb) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const g = rand();
      const len = R * (g < 0.1 ? 0.55 + rand() * 0.2 : g > 0.9 ? 1.02 + rand() * 0.14 : 0.74 + rand() * 0.3);
      branches.push({ t, y, ang, len, droop: 0.18 + 0.25 * (1 - t) + rand() * 0.08 });
    }
  }
  return branches;
}

function branchPoint(br, s, out) {
  // 枝条从树干斜向上伸出，末端微微下垂
  const r = 0.12 + s * br.len;
  const y = br.y + s * br.len * 0.32 - s * s * br.len * br.droop;
  return out.set(Math.cos(br.ang) * r, y, Math.sin(br.ang) * r);
}

function createFoliage(rand, branches, pxScale) {
  const COUNT = 52000;
  const pos = new Float32Array(COUNT * 3);
  const sc = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const size = new Float32Array(COUNT);
  const delay = new Float32Array(COUNT);
  const glow = new Float32Array(COUNT);
  const normal = new Float32Array(COUNT * 3);
  const totalLen = branches.reduce((s, b) => s + b.len, 0);
  const v = new THREE.Vector3(), tmp = new THREE.Vector3();
  const dark = new THREE.Color(0.006, 0.03, 0.016);
  const mid = new THREE.Color(0.018, 0.085, 0.04);
  const tip = new THREE.Color(0.06, 0.2, 0.085);
  const snow = new THREE.Color(0.62, 0.7, 0.82);
  const c = new THREE.Color();
  let i = 0;
  for (const br of branches) {
    const n = Math.round((br.len / totalLen) * COUNT * 0.85);
    for (let k = 0; k < n && i < COUNT; k++, i++) {
      const s = Math.pow(rand(), 0.6); // 越靠近枝梢越密
      branchPoint(br, s, v);
      // 针叶簇：在枝条周围散开，枝梢更蓬松
      const spread = 0.12 + 0.34 * s;
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * spread;
      tmp.set(-Math.sin(br.ang), 0, Math.cos(br.ang)); // 枝条的侧向
      v.addScaledVector(tmp, Math.cos(ang) * rr);
      v.y += Math.sin(ang) * rr * 0.6;
      pos.set([v.x, v.y, v.z], i * 3);
      const outer = s;
      c.copy(dark).lerp(mid, Math.min(1, outer * 1.4)).lerp(tip, Math.max(0, outer - 0.55) * 1.6);
      c.multiplyScalar(0.8 + rand() * 0.45);
      c.offsetHSL((rand() - 0.5) * 0.03, 0, 0);
      // 枝条上表面的积雪
      if (s > 0.55 && Math.sin(ang) > 0.5 && rand() < 0.07 + br.t * 0.05) c.copy(snow).multiplyScalar(0.45 + rand() * 0.25);
      col.set([c.r, c.g, c.b], i * 3);
      size[i] = 0.055 + rand() * 0.06;
      const h = Math.hypot(v.x, v.z) + 1e-4;
      normal.set([v.x / h, 0.35, v.z / h], i * 3);
      scatterPoint(rand, tmp); sc.set([tmp.x, tmp.y, tmp.z], i * 3);
      delay[i] = br.t * 0.75 + rand() * 0.25;
      glow[i] = rand() < 0.08 ? 1.0 + rand() * 1.2 : 0.06 + rand() * 0.2;
    }
  }
  // 剩余粒子填在树干附近，避免树心透光
  const TRUNK_N = 3000;
  const STRAY_N = SOFT_EDGE ? 2600 : 0;
  for (; i < COUNT - TRUNK_N - STRAY_N; i++) {
    const t = rand();
    const y = TREE.bottom + t * (TREE.top - TREE.bottom);
    const r = rand() * envelope(t) * 0.55;
    const a = rand() * Math.PI * 2;
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    c.copy(dark).multiplyScalar(0.6 + rand() * 0.5);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = 0.1 + rand() * 0.08;
    normal.set([Math.cos(a), 0.3, Math.sin(a)], i * 3);
    scatterPoint(rand, tmp); sc.set([tmp.x, tmp.y, tmp.z], i * 3);
    delay[i] = t * 0.75 + rand() * 0.25;
    glow[i] = 0.15 + rand() * 0.3;
  }
  // 轮廓外侧的零星针叶：越往外越稀、越小、越暗
  for (let k = 0; k < STRAY_N; k++, i++) {
    const t = Math.pow(rand(), 0.85) * 0.97;
    const y = TREE.bottom + t * (TREE.top - TREE.bottom) + (rand() - 0.5) * 0.4;
    const out = Math.pow(rand(), 2.2);
    const r = envelope(t) * (0.96 + out * 0.2);
    const a = rand() * Math.PI * 2;
    pos.set([Math.cos(a) * r, y - out * 0.25, Math.sin(a) * r], i * 3);
    c.copy(mid).lerp(tip, rand() * 0.6).multiplyScalar(0.75 - out * 0.35 + rand() * 0.2);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = (0.045 + rand() * 0.04) * (1 - out * 0.4);
    normal.set([Math.cos(a), 0.35, Math.sin(a)], i * 3);
    scatterPoint(rand, tmp); sc.set([tmp.x, tmp.y, tmp.z], i * 3);
    delay[i] = rand();
    glow[i] = rand() < 0.08 ? 1.0 + rand() * 1.2 : 0.06 + rand() * 0.2;
  }
  // 树干：由树皮粒子组成，和树叶一起聚拢、散开，过渡自然
  const bark = new THREE.Color(0.045, 0.024, 0.013);
  for (; i < COUNT; i++) {
    const h = rand();
    const y = -0.2 + h * 2.3;
    const r = (0.48 - 0.18 * h) * (0.92 + rand() * 0.1);
    const a = rand() * Math.PI * 2;
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    c.copy(bark).multiplyScalar(0.7 + rand() * 0.7);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = 0.07 + rand() * 0.05;
    normal.set([Math.cos(a), 0.0, Math.sin(a)], i * 3);
    scatterPoint(rand, tmp); sc.set([tmp.x, tmp.y, tmp.z], i * 3);
    delay[i] = h * 0.15 + rand() * 0.1;
    glow[i] = 0.06 + rand() * 0.15;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aScatter', new THREE.BufferAttribute(sc, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aDelay', new THREE.BufferAttribute(delay, 1));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  g.setAttribute('aNormal', new THREE.BufferAttribute(normal, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uForm: { value: 0 }, uTime: { value: 0 }, uPx: pxScale,
      uDust: { value: new THREE.Color('#ffd28a') },
      uKeyDir: { value: new THREE.Vector3(0.55, 0.45, 0.7).normalize() },
      uMoonDir: { value: new THREE.Vector3(-0.5, 0.33, -1).normalize() },
    },
    vertexShader: /* glsl */ `
      ${MORPH_GLSL}
      attribute vec3 aColor; attribute float aSize; attribute float aGlow; attribute vec3 aNormal;
      uniform float uPx; uniform vec3 uDust; uniform vec3 uKeyDir; uniform vec3 uMoonDir;
      varying vec3 vColor;
      void main() {
        vec3 p = morph(position, aScatter, aDelay);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        // 简单的体积光照：正面暖色主光 + 背后月光勾出冷色轮廓
        vec3 N = normalize(mat3(modelMatrix) * aNormal);
        float key = max(dot(N, uKeyDir), 0.0);
        float rim = pow(max(dot(N, uMoonDir), 0.0), 2.0);
        float y01 = clamp((position.y - 1.0) / 12.0, 0.0, 1.0);
        vec3 lit = aColor * (0.45 + key * 1.05 + y01 * 0.15) + vec3(0.06, 0.09, 0.16) * rim * 0.6;
        lit += vec3(0.09, 0.045, 0.012) * pow(1.0 - y01, 3.0) * 0.8;
        // 散开时变成发光的金色星尘
        // 散开时：主题色光尘为主，夹杂暖白色亮点和少量原本的绿色针叶
        float pick = fract(aDelay * 91.7);
        vec3 tone = pick < 0.62 ? uDust : pick < 0.82 ? vec3(1.0, 0.92, 0.78) : aColor * 6.0;
        float bright = (0.45 + aGlow * 0.6) * (pick < 0.18 ? 1.9 : 1.0);
        vec3 dust = tone * bright * (0.65 + 0.35 * sin(uTime * (1.5 + pick * 2.0) + aDelay * 40.0));
        vColor = mix(dust, lit, vE);
        float sz = mix(aSize * (0.5 + fract(aDelay * 37.0) * 0.8), aSize, vE);
        float near = smoothstep(2.0, 7.0, -mv.z) * step(0.15 * (1.0 - vE), fract(aDelay * 53.1));
        gl_PointSize = clamp(sz * uPx / -mv.z, 1.0, mix(9.0, 26.0, vE)) * mix(near, 1.0, vE);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float d = length(q);
        if (d > 0.5) discard;
        gl_FragColor = vec4(vColor * (1.0 - d * 0.6), 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}

/* ---------- 彩灯 ---------- */
function createFairyLights(rand, branches, pxScale) {
  const COUNT = 520;
  const pos = new Float32Array(COUNT * 3), sc = new Float32Array(COUNT * 3);
  const delay = new Float32Array(COUNT), phase = new Float32Array(COUNT), pick = new Float32Array(COUNT);
  const v = new THREE.Vector3();
  for (let i = 0; i < COUNT; i++) {
    const br = branches[Math.floor(rand() * branches.length)];
    branchPoint(br, 0.75 + rand() * 0.25, v);
    v.y += 0.06;
    pos.set([v.x, v.y, v.z], i * 3);
    scatterPoint(rand, v); sc.set([v.x, v.y, v.z], i * 3);
    delay[i] = br.t * 0.75 + rand() * 0.25;
    phase[i] = rand() * 100;
    pick[i] = Math.floor(rand() * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aScatter', new THREE.BufferAttribute(sc, 3));
  g.setAttribute('aDelay', new THREE.BufferAttribute(delay, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aPick', new THREE.BufferAttribute(pick, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uForm: { value: 0 }, uTime: { value: 0 }, uPx: pxScale,
      uC0: { value: new THREE.Color() }, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() }, uC3: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      ${MORPH_GLSL}
      attribute float aPhase; attribute float aPick;
      uniform float uPx; uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
      varying vec3 vColor;
      void main() {
        vec3 p = morph(position, aScatter, aDelay);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vec3 c = aPick < 0.5 ? uC0 : aPick < 1.5 ? uC1 : aPick < 2.5 ? uC2 : uC3;
        float tw = 0.55 + 0.45 * sin(uTime * (1.5 + fract(aPhase) * 2.5) + aPhase);
        vColor = c * (0.25 + tw * 1.5) * mix(0.55, 1.0, vE);
        gl_PointSize = clamp(0.36 * uPx / -mv.z, 2.0, 18.0) * smoothstep(1.5, 5.0, -mv.z);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = exp(-d * d * 9.0) + exp(-d * d * 2.2) * 0.25;
        gl_FragColor = vec4(vColor * a, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}

/* ---------- 盘旋向上的光带 ---------- */
function createSpiral(rand, pxScale) {
  const PER = 1500, STRANDS = 2;
  const COUNT = PER * STRANDS;
  const pos = new Float32Array(COUNT * 3), s = new Float32Array(COUNT), strand = new Float32Array(COUNT), jit = new Float32Array(COUNT * 3);
  for (let k = 0; k < STRANDS; k++) {
    for (let i = 0; i < PER; i++) {
      const idx = k * PER + i;
      s[idx] = i / PER;
      strand[idx] = k;
      jit.set([(rand() - 0.5), (rand() - 0.5), rand()], idx * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
  g.setAttribute('aStrand', new THREE.BufferAttribute(strand, 1));
  g.setAttribute('aJit', new THREE.BufferAttribute(jit, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }, uReveal: { value: 0 }, uSpread: { value: 1 }, uPx: pxScale,
      uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() },
      uBottom: { value: TREE.bottom - 0.2 }, uTop: { value: TREE.top + 0.1 }, uR: { value: TREE.radius },
    },
    vertexShader: /* glsl */ `
      attribute float aS; attribute float aStrand; attribute vec3 aJit;
      uniform float uTime; uniform float uReveal; uniform float uSpread; uniform float uPx; uniform vec3 uColA; uniform vec3 uColB;
      uniform float uBottom; uniform float uTop; uniform float uR;
      varying vec3 vColor; varying float vA;
      const float TURNS = 4.6;
      void main() {
        float s = aS;
        float y = mix(uBottom, uTop, s);
        float env = uR * pow(1.0 - s, 0.92) * 0.98 + 0.55;
        float ang = s * TURNS * 6.2831853 + aStrand * 3.14159265 - uTime * 0.12;
        // 光点像彗星一样沿螺旋线向上流动
        float flow = fract(s * 3.0 - uTime * 0.16 + aStrand * 0.5);
        float head = pow(flow, 7.0);
        // 从彗星头部飘散出的细碎光点
        float shed = 0.0;
        float r = env + aJit.x * 0.12 + shed * 0.6;
        vec3 p = vec3(cos(ang) * r, y + aJit.y * 0.12 + shed * 0.5, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float ends = smoothstep(0.0, 0.05, s) * smoothstep(1.0, 0.94, s);
        float reveal = smoothstep(uReveal, uReveal - 0.06, s);
        vec3 base = aStrand < 0.5 ? uColA : uColB;
        vColor = mix(base, vec3(1.0, 0.98, 0.92), head * 0.6) * (0.05 + head * 1.4);
        vA = ends * reveal;
        gl_PointSize = clamp((0.12 + head * 0.16) * uPx / -mv.z, 1.0, 14.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = exp(-d * d * 5.0);
        gl_FragColor = vec4(vColor * a * vA, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}

/* ---------- 树顶大星星 ---------- */
function starShape(outer, inner) {
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  sh.closePath();
  return sh;
}

function createTopStar() {
  const group = new THREE.Group();
  const geo = new THREE.ExtrudeGeometry(starShape(0.95, 0.4), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 4, curveSegments: 1 });
  geo.center();
  const mat = new THREE.MeshPhysicalMaterial({ color: '#ffc25a', metalness: 0.6, roughness: 0.3, emissive: '#ffa63a', emissiveIntensity: 1.0, clearcoat: 0.6, envMapIntensity: 0.8 });
  const star = new THREE.Mesh(geo, mat);
  group.add(star);

  // 星星周围一圈很淡的柔光，让发光的星体和夜空过渡自然（不画光柱）
  const haloMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ffb04a') }, uAmp: { value: 1 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uAmp;
      varying vec2 vUv;
      void main() {
        float r = length((vUv - 0.5) * 2.0);
        float glow = exp(-r * r * 6.0) * 0.5 + exp(-r * 3.5) * 0.12;
        gl_FragColor = vec4(uColor * glow * uAmp * smoothstep(1.0, 0.6, r), 1.0);
      }`,
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), haloMat);
  halo.renderOrder = 5;
  group.add(halo);
  const light = new THREE.PointLight('#ffa850', 6, 14, 1.6);
  group.add(light);
  group.position.y = TREE.starY;
  return { group, star, halo, haloMat, light, mat };
}

/* ---------- 挂饰：金属球、拐杖糖、小星星 ---------- */
function candyCaneTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f7f3ea'; g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#c4141f';
  for (let y = -64; y < 320; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(64, y + 24); g.lineTo(64, y + 38); g.lineTo(0, y + 14); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function createOrnaments(rand, branches) {
  // 额外装饰成树时的位置：树心里面，看不见
  const hiddenPoint = () => new THREE.Vector3((rand() - 0.5) * 0.6, TREE.bottom + 1 + rand() * 8, (rand() - 0.5) * 0.6);
  const items = []; // { mesh, index, tp, sp, delay, scale, rotY, kind }
  const v = new THREE.Vector3();
  const pickTip = (minT, maxT, sMin) => {
    let br;
    do { br = branches[Math.floor(rand() * branches.length)]; } while (br.t < minT || br.t > maxT);
    branchPoint(br, sMin + rand() * (0.98 - sMin), v);
    return { pos: v.clone(), br };
  };

  // 挂饰球
  const BALLS = 150, BALLS_X = 90;
  const ballGeo = new THREE.SphereGeometry(1, 32, 20);
  const ballMat = new THREE.MeshPhysicalMaterial({ metalness: 0.85, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.1, envMapIntensity: 1.25 });
  const balls = new THREE.InstancedMesh(ballGeo, ballMat, BALLS + BALLS_X);
  const capGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.32, 12);
  capGeo.translate(0, 1.05, 0);
  const capMat = new THREE.MeshStandardMaterial({ color: '#d8b36a', metalness: 1, roughness: 0.3 });
  const caps = new THREE.InstancedMesh(capGeo, capMat, BALLS + BALLS_X);
  for (let i = 0; i < BALLS; i++) {
    const { pos, br } = pickTip(0.02, 0.9, 0.78);
    pos.y -= 0.22;
    items.push({ mesh: balls, also: caps, index: i, tp: pos, sp: scatterPoint(rand, new THREE.Vector3(), 17), delay: br.t * 0.75 + rand() * 0.25,
      scale: (0.2 + rand() * 0.16) * (1.15 - br.t * 0.45), rotY: rand() * Math.PI * 2, kind: 'ball', colorSlot: Math.floor(rand() * 5) });
  }
  for (let i = BALLS; i < BALLS + BALLS_X; i++) {
    items.push({ mesh: balls, also: caps, index: i, tp: hiddenPoint(), sp: scatterPoint(rand, new THREE.Vector3(), 16), delay: rand(),
      scale: 0.22 + rand() * 0.2, rotY: rand() * Math.PI * 2, kind: 'ball', colorSlot: Math.floor(rand() * 5), extra: true });
  }

  // 拐杖糖
  const CANES = 34, CANES_X = 30;
  const path = new THREE.CurvePath();
  path.add(new THREE.LineCurve3(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0.55, 0)));
  path.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.55, 0), new THREE.Vector3(0, 1.05, 0), new THREE.Vector3(0.38, 1.0, 0)));
  path.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.38, 1.0, 0), new THREE.Vector3(0.62, 0.95, 0), new THREE.Vector3(0.6, 0.62, 0)));
  const caneGeo = new THREE.TubeGeometry(path, 48, 0.085, 10, false);
  const caneTex = candyCaneTexture();
  caneTex.repeat.set(1, 3);
  const caneMat = new THREE.MeshPhysicalMaterial({ map: caneTex, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.15, envMapIntensity: 0.6 });
  const canes = new THREE.InstancedMesh(caneGeo, caneMat, CANES + CANES_X);
  for (let i = 0; i < CANES; i++) {
    const { pos, br } = pickTip(0.05, 0.75, 0.8);
    items.push({ mesh: canes, index: i, tp: pos, sp: scatterPoint(rand, new THREE.Vector3(), 17), delay: br.t * 0.75 + rand() * 0.25,
      scale: 0.42 + rand() * 0.12, rotY: -br.ang + Math.PI / 2 + (rand() - 0.5) * 0.6, kind: 'cane' });
  }
  for (let i = CANES; i < CANES + CANES_X; i++) {
    items.push({ mesh: canes, index: i, tp: hiddenPoint(), sp: scatterPoint(rand, new THREE.Vector3(), 16), delay: rand(),
      scale: 0.45 + rand() * 0.15, rotY: rand() * Math.PI * 2, kind: 'cane', extra: true });
  }

  // 小金星
  const STARS = 44, STARS_X = 40;
  const sGeo = new THREE.ExtrudeGeometry(starShape(1, 0.45), { depth: 0.25, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2, curveSegments: 1 });
  sGeo.center();
  const sMat = new THREE.MeshPhysicalMaterial({ color: '#f1c75b', metalness: 1, roughness: 0.25, emissive: '#7a4f10', emissiveIntensity: 0.5, envMapIntensity: 1.3 });
  const stars = new THREE.InstancedMesh(sGeo, sMat, STARS + STARS_X);
  for (let i = 0; i < STARS; i++) {
    const { pos, br } = pickTip(0.08, 0.85, 0.85);
    items.push({ mesh: stars, index: i, tp: pos, sp: scatterPoint(rand, new THREE.Vector3(), 17), delay: br.t * 0.75 + rand() * 0.25,
      scale: 0.22 + rand() * 0.08, rotY: -br.ang + Math.PI / 2, kind: 'star' });
  }
  for (let i = STARS; i < STARS + STARS_X; i++) {
    items.push({ mesh: stars, index: i, tp: hiddenPoint(), sp: scatterPoint(rand, new THREE.Vector3(), 16), delay: rand(),
      scale: 0.26 + rand() * 0.12, rotY: rand() * Math.PI * 2, kind: 'star', extra: true });
  }

  // 只在散开时出现的小礼物盒（实例化：盒子 + 十字丝带）
  const GIFTS_X = 36;
  const gBoxGeo = new RoundedBoxGeometry(1, 0.8, 1, 2, 0.04);
  const gBoxMat = new THREE.MeshPhysicalMaterial({ roughness: 0.55, clearcoat: 0.3, envMapIntensity: 0.5 });
  const gBoxes = new THREE.InstancedMesh(gBoxGeo, gBoxMat, GIFTS_X);
  const ribParts = [new THREE.BoxGeometry(1.03, 0.83, 0.16), new THREE.BoxGeometry(0.16, 0.83, 1.03)];
  const gRibGeo = mergeGeometries(ribParts);
  const gRibMat = new THREE.MeshPhysicalMaterial({ color: '#e2c062', metalness: 0.5, roughness: 0.3, sheen: 1, sheenColor: new THREE.Color('#ffe9a8') });
  const gRibs = new THREE.InstancedMesh(gRibGeo, gRibMat, GIFTS_X);
  const giftColors = ['#9e1b24', '#13492f', '#1e2d5a', '#d3a548', '#7c1630', '#ece6da', '#5a1d6b', '#0f3a5c'];
  for (let i = 0; i < GIFTS_X; i++) {
    gBoxes.setColorAt(i, new THREE.Color(giftColors[Math.floor(rand() * giftColors.length)]));
    items.push({ mesh: gBoxes, also: gRibs, index: i, tp: hiddenPoint(), sp: scatterPoint(rand, new THREE.Vector3(), 16), delay: rand(),
      scale: 0.45 + rand() * 0.35, rotY: rand() * Math.PI * 2, kind: 'gift', extra: true });
  }

  const meshes = [balls, caps, canes, stars, gBoxes, gRibs];
  meshes.forEach((m) => { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; });
  return { items, meshes, balls };
}

/* ---------- 树下的礼物盒 ---------- */
// 包装纸纹理：条纹 / 圆点 / 星星 / 格纹，带一点纸面的细微颗粒
function giftPaper(base, accent, pattern) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  g.fillStyle = accent; g.strokeStyle = accent;
  if (pattern === 'stripe') {
    g.lineWidth = 14;
    for (let x = -S; x < S * 2; x += 48) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S, S); g.stroke(); }
  } else if (pattern === 'dots') {
    for (let y = 0; y < S; y += 32) for (let x = (y / 32) % 2 ? 16 : 0; x < S + 16; x += 32) { g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); }
  } else if (pattern === 'stars') {
    const star = (cx, cy, r) => { g.beginPath(); for (let i = 0; i < 10; i++) { const rr = i % 2 ? r * 0.45 : r; const a = (i / 10) * Math.PI * 2 - Math.PI / 2; g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } g.fill(); };
    for (let y = 20; y < S; y += 56) for (let x = (y / 56) % 2 ? 46 : 18; x < S; x += 56) star(x, y, 9);
  } else if (pattern === 'plaid') {
    g.globalAlpha = 0.35; g.lineWidth = 18;
    for (let x = 0; x < S; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); g.beginPath(); g.moveTo(0, x); g.lineTo(S, x); g.stroke(); }
    g.globalAlpha = 0.6; g.lineWidth = 3;
    for (let x = 22; x < S; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); g.beginPath(); g.moveTo(0, x); g.lineTo(S, x); g.stroke(); }
    g.globalAlpha = 1;
  }
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * 14; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// 接触阴影：礼物和树脚下的一团柔和暗影，让物体“落”在雪地上
function contactShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  rg.addColorStop(0, 'rgba(0,0,0,0.75)');
  rg.addColorStop(0.5, 'rgba(0,0,0,0.35)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// 蝴蝶结：两个扁平的环 + 两条垂下的飘带 + 中间的结
function bowGeometry() {
  const parts = [];
  for (const sx of [-1, 1]) {
    const loop = new THREE.TorusGeometry(0.17, 0.045, 10, 28);
    loop.scale(1, 0.62, 0.55);
    loop.rotateZ(sx * 0.5);
    loop.translate(sx * 0.16, 0.08, 0);
    parts.push(loop);
    const tail = new THREE.BoxGeometry(0.07, 0.24, 0.018, 1, 4, 1);
    const p = tail.attributes.position;
    for (let k = 0; k < p.count; k++) p.setZ(k, p.getZ(k) + Math.pow(p.getY(k) + 0.12, 2) * 0.8);
    tail.rotateZ(sx * 0.55);
    tail.translate(sx * 0.08, -0.02, 0.06);
    parts.push(tail);
  }
  const knot = new THREE.SphereGeometry(0.065, 12, 10);
  knot.scale(1.2, 0.85, 1);
  knot.translate(0, 0.04, 0);
  parts.push(knot);
  const merged = mergeGeometries(parts.map((g) => { g.deleteAttribute('uv'); return g.toNonIndexed(); }));
  merged.computeVertexNormals();
  return merged;
}

function createGifts(rand) {
  const group = new THREE.Group();
  const specs = [
    { box: '#8f1520', acc: '#b52a33', pat: 'stripe', ribbon: '#d8b45c', w: 1.5, h: 1.05, d: 1.3, x: 2.7, z: 2.2 },
    { box: '#123f2a', acc: '#d7c07a', pat: 'stars', ribbon: '#b71f2a', w: 1.1, h: 0.82, d: 1.1, x: 3.9, z: 0.3 },
    { box: '#e9e2d4', acc: '#b9283a', pat: 'dots', ribbon: '#a51c26', w: 1.0, h: 1.35, d: 1.0, x: -2.8, z: 2.0 },
    { box: '#1b2850', acc: '#d7b866', pat: 'stars', ribbon: '#d8b45c', w: 1.7, h: 0.72, d: 1.2, x: -0.9, z: 3.4 },
    { box: '#c99a43', acc: '#e7c878', pat: 'plaid', ribbon: '#8f1520', w: 0.8, h: 0.68, d: 0.8, x: 1.0, z: 3.7 },
    { box: '#6d1329', acc: '#2b5c3f', pat: 'plaid', ribbon: '#efe7d6', w: 1.2, h: 0.92, d: 1.2, x: -3.9, z: 0.1 },
    { box: '#234f3e', acc: '#c2343c', pat: 'stripe', ribbon: '#e6c66f', w: 0.9, h: 0.6, d: 1.4, x: 1.6, z: -3.2 },
    { box: '#a8202a', acc: '#f0e6d2', pat: 'dots', ribbon: '#efe7d6', w: 1.3, h: 1.0, d: 1.0, x: -2.0, z: -3.0 },
    { box: '#efe9dc', acc: '#1f5a3a', pat: 'stripe', ribbon: '#1f5a3a', w: 0.7, h: 0.55, d: 0.7, x: 4.6, z: 2.0 },
    { box: '#5a1d6b', acc: '#e2c46e', pat: 'stars', ribbon: '#e2c46e', w: 0.95, h: 0.75, d: 0.8, x: -4.5, z: 2.4 },
    { box: '#0f3a5c', acc: '#efe7d6', pat: 'dots', ribbon: '#c8323a', w: 0.75, h: 1.1, d: 0.75, x: 3.4, z: -2.0 },
    { box: '#b8862f', acc: '#8f1520', pat: 'plaid', ribbon: '#8f1520', w: 0.65, h: 0.5, d: 0.9, x: -0.2, z: 4.7 },
  ];
  const bow = bowGeometry();
  const shadowTex = contactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, color: '#000', opacity: 1 });
  shadowMat.polygonOffset = true; shadowMat.polygonOffsetFactor = -2;
  const gifts = [];
  for (const s of specs) {
    const g = new THREE.Group();
    const paper = giftPaper(s.box, s.acc, s.pat);
    paper.repeat.set(Math.max(1, s.w), Math.max(1, s.h));
    const boxMat = new THREE.MeshPhysicalMaterial({ map: paper, roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.5, envMapIntensity: 0.45 });
    const ribMat = new THREE.MeshPhysicalMaterial({ color: s.ribbon, roughness: 0.32, metalness: 0.15, sheen: 1, sheenColor: new THREE.Color(s.ribbon), sheenRoughness: 0.3, clearcoat: 0.6, envMapIntensity: 0.9 });
    const box = new THREE.Mesh(new RoundedBoxGeometry(s.w, s.h, s.d, 3, 0.035), boxMat);
    box.position.y = s.h / 2;
    g.add(box);
    const r1 = new THREE.Mesh(new RoundedBoxGeometry(s.w + 0.025, s.h + 0.025, 0.15, 2, 0.01), ribMat);
    r1.position.y = s.h / 2;
    const r2 = new THREE.Mesh(new RoundedBoxGeometry(0.15, s.h + 0.025, s.d + 0.025, 2, 0.01), ribMat);
    r2.position.y = s.h / 2;
    g.add(r1, r2);
    const b = new THREE.Mesh(bow, ribMat);
    b.position.y = s.h + 0.02;
    b.scale.setScalar(Math.min(1.25, 0.8 + s.w * 0.25));
    b.rotation.y = rand() * 0.6 - 0.3;
    g.add(b);
    group.add(g);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat.clone());
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(s.x, groundHeight(s.x, s.z) + 0.02, s.z);
    shadow.scale.set(s.w * 1.9, s.d * 1.9, 1);
    group.add(shadow);

    const rotY = rand() * Math.PI;
    gifts.push({ g, shadow, tp: new THREE.Vector3(s.x, groundHeight(s.x, s.z) - 0.04, s.z), sp: scatterPoint(rand, new THREE.Vector3(), 17), delay: rand() * 0.25, rotY,
      spin: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5), ang: new THREE.Vector3() });
  }
  // 树脚下的大片接触阴影
  const treeShadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat.clone());
  treeShadow.rotation.x = -Math.PI / 2;
  treeShadow.position.y = 0.015;
  treeShadow.scale.set(11, 11, 1);
  group.add(treeShadow);
  return { group, gifts, treeShadow };
}

function createTrunk() {
  const geo = new THREE.CylinderGeometry(0.3, 0.48, 2.4, 18, 4);
  geo.translate(0, 1.0, 0);
  const mat = new THREE.MeshStandardMaterial({ color: '#3b2418', roughness: 0.95, metalness: 0, transparent: true, opacity: 0 });
  return new THREE.Mesh(geo, mat);
}

/* ================= 组装 ================= */
export function createTree({ pxScale }) {
  const rand = createRandom(2024);
  const group = new THREE.Group();
  const branches = buildBranches(rand);
  const foliage = createFoliage(rand, branches, pxScale);
  const lights = createFairyLights(rand, branches, pxScale);
  const spiral = createSpiral(rand, pxScale);
  const topStar = createTopStar();
  const ornaments = createOrnaments(rand, branches);
  const gifts = createGifts(rand);
  const trunk = createTrunk();
  group.add(trunk, foliage, ...ornaments.meshes, lights, spiral, topStar.group, gifts.group);

  let form = 0; // 0 = 散开，1 = 成树
  let formTarget = 0;
  const themeColors = { orn: [], lights: [], spiralA: new THREE.Color(), spiralB: new THREE.Color(), dust: new THREE.Color(), star: new THREE.Color() };
  const themeTarget = { orn: [], lights: [], spiralA: new THREE.Color(), spiralB: new THREE.Color(), dust: new THREE.Color(), star: new THREE.Color() };
  for (let i = 0; i < 5; i++) { themeColors.orn.push(new THREE.Color()); themeTarget.orn.push(new THREE.Color()); }
  for (let i = 0; i < 4; i++) { themeColors.lights.push(new THREE.Color()); themeTarget.lights.push(new THREE.Color()); }

  function setTheme(theme, instant = false) {
    theme.ornaments.forEach((c, i) => themeTarget.orn[i].set(c));
    theme.lights.forEach((c, i) => themeTarget.lights[i].set(c));
    themeTarget.spiralA.set(theme.spiral[0]); themeTarget.spiralB.set(theme.spiral[1]);
    themeTarget.dust.set(theme.dust); themeTarget.star.set(theme.star);
    if (instant) blendTheme(1);
  }

  const tmpC = new THREE.Color();
  function blendTheme(k) {
    themeColors.orn.forEach((c, i) => c.lerp(themeTarget.orn[i], k));
    themeColors.lights.forEach((c, i) => c.lerp(themeTarget.lights[i], k));
    themeColors.spiralA.lerp(themeTarget.spiralA, k); themeColors.spiralB.lerp(themeTarget.spiralB, k);
    themeColors.dust.lerp(themeTarget.dust, k); themeColors.star.lerp(themeTarget.star, k);
    const lu = lights.material.uniforms;
    [lu.uC0, lu.uC1, lu.uC2, lu.uC3].forEach((u, i) => u.value.copy(themeColors.lights[i]));
    spiral.material.uniforms.uColA.value.copy(themeColors.spiralA);
    spiral.material.uniforms.uColB.value.copy(themeColors.spiralB);
    foliage.material.uniforms.uDust.value.copy(themeColors.dust);
    topStar.haloMat.uniforms.uColor.value.copy(themeColors.star);
    for (const it of ornaments.items) {
      if (it.kind !== 'ball') continue;
      tmpC.copy(themeColors.orn[it.colorSlot]);
      ornaments.balls.setColorAt(it.index, tmpC);
    }
    if (ornaments.balls.instanceColor) ornaments.balls.instanceColor.needsUpdate = true;
  }

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), qs = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0), tumble = new THREE.Euler();
  let revealT = 0;
  let starAppear = 0;

  function update(dt, time) {
    // 聚合慢一点、散开快一点
    const rate = 1.0;
    form += Math.sign(formTarget - form) * Math.min(Math.abs(formTarget - form), rate * dt);
    blendTheme(1 - Math.exp(-dt * 3));

    for (const mat of [foliage.material, lights.material]) { mat.uniforms.uForm.value = form; mat.uniforms.uTime.value = time; }
    spiral.material.uniforms.uTime.value = time;
    // 光带在页面打开时自下而上出现一次，之后一直存在；散开时绕得更宽
    revealT = Math.min(1.08, revealT + dt * 0.45);
    spiral.material.uniforms.uReveal.value = revealT;

    for (const it of ornaments.items) {
      const e = morphCPU(pv, it.tp, it.sp, it.delay, form, time);
      if (it.kind === 'ball' && !it.extra) {
        q.setFromAxisAngle(yAxis, it.rotY);
      } else {
        tumble.set(time * 0.7 + it.delay * 9, it.rotY + time * 0.5, time * 0.4);
        qs.setFromEuler(tumble);
        q.setFromAxisAngle(yAxis, it.rotY).slerp(qs, 1 - e);
      }
      sv.setScalar(it.extra ? Math.max(0.0001, it.scale * Math.pow(1 - e, 0.6)) : it.scale * (0.55 + 0.45 * e));
      m4.compose(pv, q, sv);
      it.mesh.setMatrixAt(it.index, m4);
      if (it.also) it.also.setMatrixAt(it.index, m4);
    }
    for (const m of ornaments.meshes) m.instanceMatrix.needsUpdate = true;

    // 树干模型只在快成型时淡入，过渡阶段由树皮粒子负责
    const trunkK = THREE.MathUtils.smoothstep(form, 0.82, 1.0);
    trunk.material.opacity = trunkK;
    trunk.material.depthWrite = trunkK > 0.95;
    trunk.visible = trunkK > 0.005;

    // 礼物跟着粒子一起飞散、翻滚；聚合时落回树下
    for (const gft of gifts.gifts) {
      const e = morphCPU(pv, gft.tp, gft.sp, gft.delay, form, time);
      gft.g.position.copy(pv);
      const tumbleK = 1 - e;
      gft.ang.addScaledVector(gft.spin, dt * 0.9 * tumbleK);
      gft.g.rotation.set(gft.ang.x * tumbleK, gft.rotY + gft.ang.y * tumbleK, gft.ang.z * tumbleK);
      gft.g.scale.setScalar(0.7 + 0.3 * e);
      gft.shadow.material.opacity = Math.pow(e, 4);
    }
    gifts.treeShadow.material.opacity = 0.8 * THREE.MathUtils.smoothstep(form, 0.6, 1.0);

    // 星星一直留在树顶；只在页面刚打开时淡入一次。本体自发光会“呼吸”
    starAppear = Math.min(1, starAppear + dt * 0.8);
    const starK = THREE.MathUtils.smoothstep(starAppear, 0, 1);
    topStar.group.scale.setScalar(Math.max(0.001, starK));
    topStar.star.rotation.y = Math.sin(time * 0.8) * 0.35;
    topStar.haloMat.uniforms.uAmp.value = 0.36;
    topStar.light.intensity = 6 * starK * (0.6 + 0.4 * form);
    topStar.mat.emissive.copy(themeColors.star);
    topStar.mat.emissiveIntensity = 1.45;
  }

  setTheme({ ornaments: ['#b3121f', '#d9a441', '#8e0c18', '#e8c169', '#f2efe9'], lights: ['#ffcf7a', '#ffb347', '#ffe6b0', '#ff7a5c'], spiral: ['#ffd27a', '#ff9a4d'], dust: '#ffd28a', star: '#ffcc55' }, true);

  return {
    group,
    halo: topStar.halo,
    starGroup: topStar.group,
    get form() { return form; },
    setFormTarget(v) { formTarget = v; },
    setFormImmediate(v) { form = formTarget = v; },
    setTheme,
    update,
  };
}
