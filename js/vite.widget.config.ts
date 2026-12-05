import { defineConfig } from 'vite';

// Self-contained script for <script src="https://crm.lamun.id/widget.js" data-app-key="…" async>.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2020',
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: 'src/embed.ts',
      name: 'LamunCRMWidget',
      formats: ['iife'],
      fileName: () => 'widget.js',
    },
  },
  esbuild: { legalComments: 'none' },
});
