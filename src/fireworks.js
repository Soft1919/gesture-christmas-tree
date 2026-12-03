import * as THREE from 'three';

// 烟花：
// - 升空：一颗暗金色的火球，拖着细碎的火星
// - 炸开：火花先是白热色，再变成本色，最后暗淡熄灭
// - 每颗火花都会留下逐渐熄灭的余烬，连起来就是真实烟花那种“拖尾”
// - 空气阻力很强：炸开后迅速减速，再在重力下慢慢垂落
// - 爆炸瞬间会把雪地、雪山照亮一下
const MAX = 60000;

export function createFireworks({ pxScale }) {
  const pos = new Float32Array(MAX * 3);
  const vel = new Float32Array(MAX * 3);
  const base = new Float32Array(MAX * 3);   // 本色
  const col = new Float32Array(MAX * 3);    // 当前颜色（上传给 GPU）
  const life = new Float32Array(MAX);
  const total = new Float32Array(MAX);
  const size = new Float32Array(MAX);
  const kind = new Uint8Array(MAX);         // 0 空闲 1 火花（会留尾迹） 2 余烬 3 闪烁火花 4 会分裂的火花 5 棕榈光束（粗尾迹）
  const grav = new Float32Array(MAX);
  const dragK = new Float32Array(MAX);
  let cursor = 0;

  const g = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSize = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', aPos);
  g.setAttribute('aColor', aCol);
  g.setAttribute('aSize', aSize);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uPx: pxScale },
    vertexShader: /* glsl */ `
      attribute vec3 aColor; attribute float aSize;
      uniform float uPx; varying vec3 vColor;
      void main() {
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize <= 0.0 ? 0.0 : clamp(aSize * uPx / -mv.z, 1.0, 16.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vColor * exp(-d * d * 5.0), 1.0);
      }`,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;

  const rockets = [];
  const flash = new THREE.Color(0, 0, 0);
  const flashes = []; // { color, t }
  const c = new THREE.Color();

  function spawn(x, y, z, vx, vy, vz, color, l, s, k, gr, dr) {
    const i = cursor; cursor = (cursor + 1) % MAX;
    const i3 = i * 3;
    pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
    vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
    base[i3] = color.r; base[i3 + 1] = color.g; base[i3 + 2] = color.b;
    life[i] = total[i] = l; size[i] = s; kind[i] = k; grav[i] = gr; dragK[i] = dr;
  }

  const PALETTE = [
    [1.0, 0.06, 0.04], [1.0, 0.5, 0.0], [1.0, 0.85, 0.1], [0.1, 1.0, 0.2],
    [0.0, 0.85, 1.0], [0.15, 0.35, 1.0], [0.75, 0.1, 1.0], [1.0, 0.12, 0.55],
  ];

  // 平面图案（爱心、五角星）：轮廓上的采样点，单位大小，在面向镜头的平面里展开
  function heartPoint(t) {
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    return [x / 17, y / 17 + 0.15];
  }
  function starPoint(t) {
    const k = (t / (Math.PI * 2)) * 10;
    const i = Math.floor(k) % 10, f = k - Math.floor(k);
    const v = (j) => { const r = j % 2 === 0 ? 1 : 0.42; const a = (j / 10) * Math.PI * 2 + Math.PI / 2; return [Math.cos(a) * r, Math.sin(a) * r]; };
    const p0 = v(i), p1 = v((i + 1) % 10);
    return [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
  }

  function explode(r) {
    const type = r.type;
    const pick = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    const pick2 = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    const setColor = (src, mul) => c.setRGB(src[0] * mul, src[1] * mul, src[2] * mul);

    if (type === 'heart' || type === 'star') {
      // 图案平面略微倾斜，避免看起来像贴纸
      const tilt = (Math.random() - 0.5) * 0.5, roll = (Math.random() - 0.5) * 0.4;
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const n = 260, speed = 14 + Math.random() * 3;
      for (let k = 0; k < n; k++) {
        const t = (k / n) * Math.PI * 2;
        let [x, y] = type === 'heart' ? heartPoint(t) : starPoint(t);
        [x, y] = [x * cr - y * sr, x * sr + y * cr];
        const sp = speed * (0.97 + Math.random() * 0.06);
        setColor(pick, 2.1);
        spawn(r.x, r.y, r.z, x * sp, y * sp, x * tilt * sp, c, 1.7 + Math.random() * 0.4, 0.34, 1, 1.6, 2.6);
      }
      // 中间点缀一些另一种颜色的火花
      for (let k = 0; k < 60; k++) {
        const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), sp = 4 + Math.random() * 3;
        setColor(pick2, 1.8);
        spawn(r.x, r.y, r.z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp, c, 1.2, 0.28, 3, 2, 2.6);
      }
    } else if (type === 'palm') {
      // 棕榈：十几道粗亮的金色光束，拖着长长的尾迹向下弯
      const n = 12 + Math.floor(Math.random() * 4);
      for (let k = 0; k < n; k++) {
        const th = (k / n) * Math.PI * 2 + Math.random() * 0.2, up = 0.25 + Math.random() * 0.55;
        const h = Math.sqrt(1 - up * up), sp = 15 + Math.random() * 3;
        c.setRGB(2.0, 1.25, 0.45);
        spawn(r.x, r.y, r.z, Math.cos(th) * h * sp, up * sp, Math.sin(th) * h * sp, c, 2.6 + Math.random() * 0.6, 0.75, 5, 4.2, 1.6);
      }
    } else if (type === 'crossette') {
      // 十字分裂：少量火花飞出一小段后，各自再炸成四瓣
      const n = 40;
      for (let k = 0; k < n; k++) {
        const yy = 1 - ((k + 0.5) / n) * 2, rr = Math.sqrt(1 - yy * yy), th = k * 2.39996323;
        const sp = 14 + Math.random() * 2;
        setColor(pick, 2.1);
        spawn(r.x, r.y, r.z, Math.cos(th) * rr * sp, yy * sp, Math.sin(th) * rr * sp, c, 0.55 + Math.random() * 0.1, 0.45, 4, 2, 2.2);
      }
    } else {
      const n = type === 'willow' ? 260 : type === 'chrys' ? 340 : 300;
      const speed = type === 'willow' ? 13 : 17 + Math.random() * 4;
      for (let k = 0; k < n; k++) {
        // 斐波那契球面：火花分布均匀，不会一团一团
        const yy = 1 - ((k + 0.5) / n) * 2, rr = Math.sqrt(1 - yy * yy), th = k * 2.39996323 + Math.random() * 0.15;
        const dx = Math.cos(th) * rr, dy = yy, dz = Math.sin(th) * rr;
        const sp = speed * (0.88 + Math.random() * 0.12);
        const inner = type === 'double' && k % 2 === 0;
        const src = inner ? pick2 : pick;
        if (type === 'willow') c.setRGB(1.4, 0.87, 0.31); else setColor(src, 2.1);
        const l = type === 'willow' ? 3.2 + Math.random() * 0.8 : 1.6 + Math.random() * 0.6;
        const glitter = type === 'chrys' || Math.random() < 0.12;
        const f = inner ? 0.55 : 1;
        spawn(r.x, r.y, r.z, dx * sp * f, dy * sp * f, dz * sp * f,
          c, l, 0.32 + Math.random() * 0.12, glitter ? 3 : 1, type === 'willow' ? 3.4 : 2.4, type === 'willow' ? 2.2 : 2.6);
      }
    }
    // 爆炸中心的一团白光
    c.setRGB(2.2, 2.0, 1.7);
    for (let k = 0; k < 24; k++) spawn(r.x, r.y, r.z, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, c, 0.18, 1.6, 2, 0, 1);
    const fc = type === 'palm' ? [1, 0.65, 0.25] : pick;
    flashes.push({ color: new THREE.Color(fc[0], fc[1], fc[2]).lerp(new THREE.Color(1, 0.95, 0.85), 0.4), t: 0 });
  }

  // 十字分裂的火花到时间后炸成四瓣
  function splitCrossette(i) {
    const i3 = i * 3;
    const vx = vel[i3], vy = vel[i3 + 1], vz = vel[i3 + 2];
    const L = Math.hypot(vx, vy, vz) || 1;
    // 与飞行方向垂直的两个方向
    const ax = [vx / L, vy / L, vz / L];
    let ux = -ax[1], uy = ax[0], uz = 0;
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul;
    const wx = ax[1] * uz - ax[2] * uy, wy = ax[2] * ux - ax[0] * uz, wz = ax[0] * uy - ax[1] * ux;
    const px = pos[i3], py = pos[i3 + 1], pz = pos[i3 + 2];
    // 分裂瞬间的小白光
    c.setRGB(2.0, 1.9, 1.6);
    for (let k = 0; k < 8; k++) spawn(px, py, pz, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, c, 0.12, 0.7, 2, 0, 1);
    // 四瓣，每瓣是一小束（6 颗火花略微散开），速度有快有慢，部分会闪烁
    const rot = Math.random() * Math.PI * 0.5;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const arms = [[cr, sr], [-cr, -sr], [-sr, cr], [sr, -cr]];
    for (const [a1, a2] of arms) {
      const dx = ux * a1 + wx * a2, dy = uy * a1 + wy * a2, dz = uz * a1 + wz * a2;
      for (let k = 0; k < 6; k++) {
        const spread = 0.16;
        const jx = dx + (Math.random() - 0.5) * spread, jy = dy + (Math.random() - 0.5) * spread, jz = dz + (Math.random() - 0.5) * spread;
        const sp = 6 + Math.random() * 3.5;
        const hot = k === 0 ? 1.25 : 1.0;
        c.setRGB(base[i3] * hot, base[i3 + 1] * hot, base[i3 + 2] * hot);
        spawn(px, py, pz, jx * sp + vx * 0.25, jy * sp + vy * 0.25, jz * sp + vz * 0.25, c,
          0.9 + Math.random() * 0.5, k === 0 ? 0.3 : 0.2 + Math.random() * 0.06, Math.random() < 0.3 ? 3 : 1, 2.2, 2.8);
      }
    }
  }

  const TYPES = ['peony', 'chrys', 'willow', 'double', 'palm', 'crossette', 'crossette'];
  return {
    points,
    flash,
    launch(count = 3, forceType) {
      for (let k = 0; k < count; k++) {
        // 左右两侧交替，避开正中间的树；单发时随机选一侧
        const flip = Math.random() < 0.5 ? -1 : 1;
        const side = (k % 2 === 0 ? -1 : 1) * flip;
        const x = side * (26 + Math.random() * 46);
        rockets.push({
          x, y: 6, z: -65 - Math.random() * 55,
          vx: (Math.random() - 0.5) * 3, vy: 32 + Math.random() * 6,
          fuse: 0.9 + Math.random() * 0.5, delay: k * 0.35 + Math.random() * 0.15,
          type: forceType || TYPES[Math.floor(Math.random() * TYPES.length)],
        });
      }
    },
    update(dt) {
      dt = Math.min(dt, 1 / 30);
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        if (r.delay > 0) { r.delay -= dt; continue; }
        r.x += r.vx * dt + Math.sin(r.fuse * 30) * 0.02; r.y += r.vy * dt; r.vy -= 9 * dt; r.fuse -= dt;
        // 升空的火球和火星
        c.setRGB(1.6, 1.1, 0.6);
        spawn(r.x, r.y, r.z, 0, 0, 0, c, 0.12, 0.55, 2, 0, 1);
        c.setRGB(1.0, 0.6, 0.3);
        for (let k = 0; k < 2; k++) spawn(r.x, r.y, r.z, (Math.random() - 0.5) * 1.5, -1 - Math.random() * 2, (Math.random() - 0.5) * 1.5, c, 0.4 + Math.random() * 0.4, 0.22, 2, 3, 1.5);
        if (r.fuse <= 0) { explode(r); rockets.splice(i, 1); }
      }

      for (let i = 0; i < MAX; i++) {
        if (kind[i] === 0) continue;
        life[i] -= dt;
        const i3 = i * 3;
        if (life[i] <= 0) {
          if (kind[i] === 4) splitCrossette(i);
          kind[i] = 0; size[i] = 0; col[i3] = col[i3 + 1] = col[i3 + 2] = 0; continue;
        }
        const dr = Math.exp(-dt * dragK[i]);
        vel[i3] *= dr; vel[i3 + 1] = vel[i3 + 1] * dr - grav[i] * dt; vel[i3 + 2] *= dr;
        pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;

        const k = life[i] / total[i]; // 1 → 0
        const age = 1 - k;
        let bright = Math.pow(k, 1.6);
        if (kind[i] === 3 && age > 0.45) bright *= Math.random() < 0.35 ? 2.2 : 0.08; // 末尾闪烁
        // 白热 → 本色 → 偏暗红的余温
        const hot = Math.max(0, 1 - age / 0.07);
        const cool = Math.max(0, age - 0.6) / 0.4;
        let r = base[i3], gg = base[i3 + 1], b = base[i3 + 2];
        r += (1.8 - r) * hot; gg += (1.7 - gg) * hot; b += (1.5 - b) * hot;
        gg *= 1 - cool * 0.25; b *= 1 - cool * 0.35;
        col[i3] = r * bright; col[i3 + 1] = gg * bright; col[i3 + 2] = b * bright;

        // 火花沿途留下余烬，形成拖尾
        if (kind[i] === 5 && age < 0.9) {
          // 棕榈光束：每帧都留下较粗的尾迹
          c.setRGB(base[i3] * 0.6, base[i3 + 1] * 0.5, base[i3 + 2] * 0.4);
          for (let q = 0; q < 2; q++) spawn(pos[i3] + (Math.random() - 0.5) * 0.3, pos[i3 + 1], pos[i3 + 2] + (Math.random() - 0.5) * 0.3, 0, -0.4, 0, c, 0.6 + Math.random() * 0.5, 0.42, 2, 1.5, 3);
        }
        if ((kind[i] === 1 || kind[i] === 3 || kind[i] === 4) && age < 0.8 && Math.random() < 0.55) {
          c.setRGB(base[i3] * 0.55, base[i3 + 1] * 0.5, base[i3 + 2] * 0.45);
          spawn(pos[i3], pos[i3 + 1], pos[i3 + 2], vel[i3] * 0.05, vel[i3 + 1] * 0.05 - 0.3, vel[i3 + 2] * 0.05, c,
            0.35 + Math.random() * 0.35, size[i] * 0.7, 2, 1.2, 3);
        }
      }
      aPos.needsUpdate = aCol.needsUpdate = aSize.needsUpdate = true;

      // 爆炸闪光：照亮地面和山，快速衰减
      flash.setRGB(0, 0, 0);
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.t += dt;
        const e = Math.exp(-f.t * 3.5) * 0.09;
        if (e < 0.001) { flashes.splice(i, 1); continue; }
        flash.r += f.color.r * e; flash.g += f.color.g * e; flash.b += f.color.b * e;
      }
    },
  };
}
