# 手势圣诞树

🎄 用手势控制的交互式 3D 粒子圣诞树——带有粒子聚散、飘雪与烟花效果。

对着摄像头握拳，漫天星尘会沿螺旋轨迹聚成一棵挂满彩球、彩灯和礼物的圣诞树；张开手掌，它又散成一片旋转的光尘。整个场景放在雪山、松林和极光之下的雪夜里，可以用手势切换配色、下雪和放烟花。

## 功能

- **粒子圣诞树**：约 5 万个粒子组成层层叠叠的枝叶，挂着金属彩球、拐杖糖、小金星和闪烁的彩灯，树下放着礼物，树顶是一颗发光的星星
- **聚合与散开**：所有元素沿同一条螺旋路径聚拢或散开；散开后挂饰和礼物会在星尘中翻滚
- **盘旋光带**：两条光带像彗星一样绕着树盘旋向上
- **雪夜场景**：多层雪山、成片的松林、会流动的极光、闪烁的星空和带冰晶反光的雪地
- **飘雪**：六角形的冰晶雪花，会旋转、摆动，雪逐渐下大、逐渐停下
- **烟花表演**：开启后每隔几秒在随机位置绽放，有牡丹、菊花、柳枝、双层、棕榈和十字分裂等样式
- **四套配色**：经典红金、冰雪银蓝、梦幻粉紫、翡翠金光

## 手势操作

| 手势 | 效果 |
|---|---|
| ✊ 握拳 | 聚成圣诞树 |
| 🖐️ 张开手掌 | 散开 |
| ↔️ 手放在画面左侧 / 右侧 | 树向左 / 向右旋转 |
| ☝️ 一根手指 | 切换配色 |
| ✌️ 两根手指 | 下雪 / 停雪 |
| 🤟 三根手指 | 开启 / 关闭烟花表演 |

数手指的手势需要保持约 0.3 秒才会触发，避免握拳和张开之间的过渡动作被误判。

没有摄像头时也可以用键盘和鼠标操作：

| 按键 | 效果 |
|---|---|
| 空格 | 聚合 / 散开 |
| 1 / 2 / 3 | 换配色 / 下雪 / 烟花表演 |
| 鼠标拖动 | 旋转 |
| H | 隐藏操作面板 |

## 运行

需要 [Node.js](https://nodejs.org/) 20.19 或更高版本。

```bash
npm install
npm run dev
```

然后用 Chrome 或 Edge 打开终端里显示的地址（默认是 http://localhost:5173 ），允许浏览器使用摄像头即可。

构建静态网站：

```bash
npm run build
```

生成的文件在 `dist/` 目录下，可以部署到任意静态网站托管服务。注意：浏览器只允许在 HTTPS 或 localhost 下使用摄像头。

## 隐私

手势识别完全在浏览器本地运行。摄像头画面只交给本地的识别模型处理，不会上传到任何服务器，也不会显示在页面上。识别模型和 WASM 文件由项目自己提供，运行时不依赖外部 CDN。

## 技术栈

- [Three.js](https://threejs.org/)：3D 渲染，自定义 GLSL 着色器实现粒子、极光、雪山和雪地，UnrealBloom 泛光后期
- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer)：手部关键点检测与手势分类
- [Vite](https://vite.dev/)：开发与构建

## 项目结构

```
├── index.html                 页面与操作面板
├── public/
│   ├── favicon.svg
│   └── models/
│       └── gesture_recognizer.task   MediaPipe 手势识别模型
├── scripts/
│   └── copy-mediapipe.mjs     运行前把 MediaPipe 的 WASM 复制到 public/mediapipe
└── src/
    ├── main.js                渲染器、灯光、交互与主循环
    ├── tree.js                圣诞树：枝叶粒子、挂饰、彩灯、光带、星星、礼物，以及聚合/散开
    ├── background.js          夜空、星星、极光、雪山、雪地、松林
    ├── snow.js                飘雪
    ├── fireworks.js           烟花
    ├── gesture.js             摄像头与手势识别
    ├── themes.js              配色主题
    ├── noise.js / glsl.js     地形与着色器用的噪声函数
    └── style.css              界面样式
```

## 第三方资源

- `public/models/gesture_recognizer.task` 来自 Google [MediaPipe](https://github.com/google-ai-edge/mediapipe)，按 Apache License 2.0 授权
- Three.js 按 MIT 许可证授权

## 许可证

[MIT](LICENSE)
