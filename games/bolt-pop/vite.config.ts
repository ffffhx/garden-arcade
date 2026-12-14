import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2022',
    minify: 'esbuild',
  },
  server: {
    host: '0.0.0.0',
    port: 5182,
  },
});
