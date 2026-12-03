// 把 MediaPipe 的 WASM 文件从 node_modules 复制到 public/mediapipe，
// 由本站自己提供，不依赖外部 CDN。在 npm run dev / build 之前自动执行
import { cpSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dest = resolve(root, 'public/mediapipe');
mkdirSync(dest, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) cpSync(resolve(src, f), resolve(dest, f));
