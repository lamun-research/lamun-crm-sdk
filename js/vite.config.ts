/// <reference types="vitest" />
import { defineConfig } from 'vite';

// Package entries (ESM + CJS). The IIFE widget.js is built by vite.widget.config.ts.
export default defineConfig({
  build: {
    outDir: 'dist/lib',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    sourcemap: true,
    lib: {
      entry: { index: 'src/index.ts', widget: 'src/widget/index.ts', server: 'src/server/index.ts' },
      formats: ['es', 'cjs'],
      fileName: (format, name) => `${name}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    rollupOptions: { external: [/^node:/] },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
