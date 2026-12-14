import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5187,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('node_modules/three')) {
            return 'three-vendor';
          }
          if (norm.includes('/src/engine/')) {
            return 'engine-3d';
          }
          if (norm.includes('/src/ui/')) {
            return 'ui-hud';
          }
          return undefined;
        },
      },
    },
  },
});
