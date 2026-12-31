import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Vite builds workers with a separate plugin list. Keep their default
  // executable descriptors, and replace only this constant in the UI graph.
  plugins: [react(), {
    name: 'p3d-ui-descriptors',
    apply: 'build',
    load(id) {
      if (id.endsWith('/libraries/basic/src/descriptor-mode.ts')) return 'export const metadataOnly=true';
    },
  }],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { outDir: '../../dist', emptyOutDir: true,
    rolldownOptions: { output: { codeSplitting: { groups: [
      { name: 'vendor-three', test: /[\\/]node_modules[\\/]three[\\/]/ },
      { name: 'vendor-mathlive', test: /[\\/]node_modules[\\/]mathlive[\\/]/ },
    ] } } },
  },
});
