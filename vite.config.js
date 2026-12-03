import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径，方便以后部署到 GitHub Pages 的子路径下
  base: './',
  server: { port: 5173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
