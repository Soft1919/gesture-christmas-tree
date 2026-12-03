import * as THREE from 'three';
import { createRandom } from './noise.js';

// 画一张 2x2 的雪花图集：三种六角冰晶 + 一种失焦的柔光雪片
function snowflakeAtlas() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d');
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineCap = 'round';
  g.shadowColor = 'rgba(255,255,255,0.9)';
  g.shadowBlur = 6;

  const arm = (len, w, branches) => {
    g.lineWidth = w;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len); g.stroke();
    for (const [at, bl, ang, bw] of branches) {
      g.lineWidth = bw;
      for (const s of [-1, 1]) {
        g.beginPath(); g.moveTo(0, -len * at);
        g.lineTo(Math.sin(ang) * bl * s, -len * at - Math.cos(ang) * bl);
        g.stroke();
      }
    }
  };
  const flake = (cx, cy, draw) => {
    for (let i = 0; i < 6; i++) {
      g.save(); g.translate(cx, cy); g.rotate((i / 6) * Math.PI * 2); draw(); g.restore();
    }
  };

  // 1：枝状冰晶
  flake(S * 0.5, S * 0.5, () => arm(S * 0.42, 9, [[0.35, S * 0.13, 1.0, 7], [0.58, S * 0.11, 1.0, 6], [0.8, S * 0.07, 1.0, 5]]));
  g.beginPath(); g.arc(S * 0.5, S * 0.5, 14, 0, Math.PI * 2); g.fill();

  // 2：星形板状冰晶
  flake(S * 1.5, S * 0.5, () => {
    arm(S * 0.4, 10, [[0.55, S * 0.16, 0.85, 8]]);
    g.beginPath(); g.moveTo(0, -S * 0.12); g.lineTo(S * 0.07, -S * 0.24); g.lineTo(0, -S * 0.32); g.lineTo(-S * 0.07, -S * 0.24); g.closePath(); g.fill();
  });
  g.lineWidth = 6;
  g.beginPath();
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI * 2; g.lineTo(S * 1.5 + Math.cos(a) * 30, S * 0.5 + Math.sin(a) * 30); }
  g.stroke();

  // 3：蕨叶状冰晶（细密分叉）
  const ferns = [];
  for (let k = 0; k < 6; k++) ferns.push([0.22 + k * 0.12, S * (0.12 - k * 0.014), 1.05, 5]);
  flake(S * 0.5, S * 1.5, () => arm(S * 0.44, 7, ferns));

  // 4：失焦的柔光雪片（近处用）
  const rg = g.createRadialGradient(S * 1.5, S * 1.5, 0, S * 1.5, S * 1.5, S * 0.45);
  rg.addColorStop(0, 'rgba(255,255,255,0.95)');
  rg.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.shadowBlur = 0;
  g.fillStyle = rg;
  g.fillRect(S, S, S, S);

  const tex = new THREE.CanvasTexture(c);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

export function createSnow({ pxScale }) {
  const rand = createRandom(5);
  const COUNT = 2500;
  const BOX = { x: 90, y: 46, z: 90 };
  const pos = new Float32Array(COUNT * 3), seed = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    // 越靠近镜头分布越密，产生纵深感
    const z = 30 - Math.pow(rand(), 1.4) * BOX.z;
    pos.set([(rand() - 0.5) * BOX.x, rand() * BOX.y, z], i * 3);
    seed.set([rand(), rand(), rand(), rand()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uTime: { value: 0 }, uAmount: { value: 0 }, uPx: pxScale, uTex: { value: snowflakeAtlas() },
      uBoxY: { value: BOX.y }, uCam: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime; uniform float uAmount; uniform float uPx; uniform float uBoxY; uniform vec3 uCam;
      varying float vAlpha; varying float vRot; varying vec2 vCell; varying float vSoft;
      void main() {
        float speed = 0.9 + aSeed.x * 1.3;
        vec3 p = position;
        p.y = mod(p.y - uTime * speed, uBoxY) - 2.0;
        // 左右飘摆 + 缓慢的风
        float t = uTime * (0.4 + aSeed.y * 0.5) + aSeed.z * 50.0;
        p.x += sin(t) * (0.6 + aSeed.w) + sin(uTime * 0.07) * 3.0;
        p.z += cos(t * 0.8) * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = -mv.z;
        // 离镜头很近的雪片是失焦的
        vSoft = smoothstep(9.0, 3.0, dist);
        float idx = floor(aSeed.w * 3.0);
        vCell = vSoft > 0.5 ? vec2(1.0, 0.0) : vec2(mod(idx, 2.0), floor(idx / 2.0) == 0.0 ? 1.0 : 0.0);
        vRot = uTime * (aSeed.y - 0.5) * 1.6 + aSeed.z * 6.28;
        float size = (0.16 + aSeed.x * 0.2) * (1.0 + vSoft * 0.6);
        gl_PointSize = clamp(size * uPx / dist, 1.5, 90.0);
        // 按密度只显示一部分雪片，实现渐入渐出
        float on = smoothstep(aSeed.z - 0.08, aSeed.z, uAmount * 1.08);
        float fadeY = smoothstep(-2.0, 2.0, p.y) * smoothstep(uBoxY - 2.0, uBoxY - 6.0, p.y);
        vAlpha = on * fadeY * mix(0.95, 0.18, vSoft) * smoothstep(2.0, 4.0, dist);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      varying float vAlpha; varying float vRot; varying vec2 vCell; varying float vSoft;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 q = gl_PointCoord - 0.5;
        if (length(q) > 0.5) discard; // 旋转后不要采样到图集里相邻的雪花
        float c = cos(vRot), s = sin(vRot);
        q = mat2(c, -s, s, c) * q + 0.5;
        q.y = 1.0 - q.y;
        vec4 t = texture2D(uTex, (q + vCell) * 0.5);
        vec3 col = vec3(0.86, 0.91, 1.0) * 1.1;
        gl_FragColor = vec4(col, t.a * vAlpha);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 10;

  let amount = 0, target = 0;
  return {
    points: pts,
    get on() { return target > 0; },
    toggle() { target = target > 0 ? 0 : 1; return target > 0; },
    update(dt, time) {
      // 慢慢变大/变小：约 8 秒到达目标密度
      // 开始下雪：约 16 秒从无到满，雪越下越大；停雪：约 5 秒逐渐停下
      const goal = target * 0.8;
      const step = dt / (goal > amount ? 16 : 5);
      amount += Math.max(-step, Math.min(step, goal - amount));
      mat.uniforms.uAmount.value = amount;
      mat.uniforms.uTime.value = time;
      pts.visible = amount > 0.003;
    },
  };
}
