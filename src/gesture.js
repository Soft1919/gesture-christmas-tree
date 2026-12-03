import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision';

// 手势识别全部在浏览器本地运行：摄像头画面只交给本地的 WASM 模型，不会上传
// 模型和 WASM 文件放在 public/ 下，由本站自己提供，不依赖 Google 的 CDN

export const GESTURES = {
  FIST: { icon: '✊', name: '握拳' },
  OPEN: { icon: '🖐️', name: '张开手掌' },
  ONE: { icon: '☝️', name: '一根手指' },
  TWO: { icon: '✌️', name: '两根手指' },
  THREE: { icon: '🤟', name: '三根手指' },
  UNKNOWN: { icon: '✋', name: '识别中…' },
  NONE: { icon: '', name: '' },
};

// 一个手势要连续保持多久才算数（毫秒）。
// 握拳/张开要快速响应；数手指的手势要更稳，避免握拳与张开之间的过渡帧被误判
const HOLD_MS = { FIST: 110, OPEN: 110, ONE: 260, TWO: 260, THREE: 260, UNKNOWN: 160, NONE: 220 };

const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const dist = (a, b) => len(sub(a, b));
const cos = (u, v) => (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v) + 1e-9);

// 用 3D 世界坐标判断手指伸直还是弯曲：只看关节角度和指尖到手腕的距离，
// 与手离镜头远近、手掌朝向、手是否倾斜都无关
function fingerState(lm, mcp, pip, dip, tip) {
  const w = lm[0];
  const straight = cos(sub(lm[pip], lm[mcp]), sub(lm[dip], lm[pip])) + cos(sub(lm[tip], lm[dip]), sub(lm[dip], lm[pip]));
  const reach = dist(lm[tip], w) / (dist(lm[pip], w) + 1e-9);
  if (straight > 1.25 && reach > 1.18) return 'ext';
  if (straight < 0.6 || reach < 1.02) return 'curl';
  return '?';
}

export function classify(result) {
  if (!result || !result.landmarks || result.landmarks.length === 0) return 'NONE';
  const wl = (result.worldLandmarks && result.worldLandmarks[0]) || result.landmarks[0];
  const f = [
    fingerState(wl, 5, 6, 7, 8),
    fingerState(wl, 9, 10, 11, 12),
    fingerState(wl, 13, 14, 15, 16),
    fingerState(wl, 17, 18, 19, 20),
  ];
  const cat = result.gestures?.[0]?.[0];
  const name = cat?.categoryName;
  const score = cat?.score ?? 0;
  const is = (pattern) => pattern.every((p, i) => p === f[i]);

  if ((name === 'Closed_Fist' && score > 0.55) || is(['curl', 'curl', 'curl', 'curl'])) return 'FIST';
  if (is(['ext', 'curl', 'curl', 'curl'])) return 'ONE';
  if (is(['ext', 'ext', 'curl', 'curl'])) return 'TWO';
  if (is(['ext', 'ext', 'ext', 'curl']) || is(['curl', 'ext', 'ext', 'ext'])) return 'THREE';
  if ((name === 'Open_Palm' && score > 0.55) || is(['ext', 'ext', 'ext', 'ext'])) return 'OPEN';
  if (name === 'Pointing_Up' && score > 0.6) return 'ONE';
  if (name === 'Victory' && score > 0.6) return 'TWO';
  return 'UNKNOWN';
}

export class GestureController {
  constructor({ video, onStatus, onGesture, onCandidate, onHand }) {
    this.video = video;
    this.onStatus = onStatus;
    this.onGesture = onGesture;
    this.onCandidate = onCandidate;
    this.onHand = onHand;
    this.stable = 'NONE';
    this.candidate = 'NONE';
    this.candidateSince = 0;
    this.lastTs = 0;
  }

  async start() {
    try {
      this.onStatus('loading', '正在加载手势识别…');
      const base = new URL('./', document.baseURI).href;
      const vision = await FilesetResolver.forVisionTasks(base + 'mediapipe');
      const model = { modelAssetPath: base + 'models/gesture_recognizer.task' };
      const opts = (delegate) => ({
        baseOptions: { ...model, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
      try {
        this.recognizer = await GestureRecognizer.createFromOptions(vision, opts('GPU'));
      } catch (e) {
        console.warn('GPU 识别不可用，改用 CPU', e);
        this.recognizer = await GestureRecognizer.createFromOptions(vision, opts('CPU'));
      }

      this.onStatus('loading', '正在打开摄像头…');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      this.video.srcObject = stream;
      await this.video.play();
      this.onStatus('ok', '手势识别已开启');
      this.loop();
    } catch (e) {
      console.error(e);
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      this.onStatus('error', denied ? '摄像头权限被拒绝，可用键盘和鼠标操作' : '手势识别启动失败，可用键盘和鼠标操作');
    }
  }

  loop() {
    const step = () => {
      this.process();
      if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(step);
      else requestAnimationFrame(step);
    };
    if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(step);
    else requestAnimationFrame(step);
  }

  process() {
    if (!this.recognizer || this.video.readyState < 2 || document.hidden) return;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    const result = this.recognizer.recognizeForVideo(this.video, ts);
    const label = classify(result);

    if (label !== this.candidate) { this.candidate = label; this.candidateSince = ts; }
    if (label !== this.stable && ts - this.candidateSince >= HOLD_MS[label]) {
      this.stable = label;
      this.onGesture(label);
    }
    this.onCandidate(label, this.stable);

    const lm = result.landmarks?.[0];
    if (lm) {
      // 手掌中心（镜像，和用户看到的方向一致）
      const ids = [0, 5, 9, 13, 17];
      let x = 0, y = 0;
      for (const i of ids) { x += lm[i].x; y += lm[i].y; }
      this.onHand({ present: true, x: 1 - x / ids.length, y: y / ids.length, stable: this.stable });
    } else {
      this.onHand({ present: false, stable: this.stable });
    }
  }
}
