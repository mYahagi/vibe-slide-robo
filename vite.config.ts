import { defineConfig } from 'vite';

// 相対パスで出力し、GitHub Pages のサブパス（/vibe-slide-robo/）でもそのまま動くようにする
export default defineConfig({
  base: './',
});
