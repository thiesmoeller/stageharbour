import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'private-planning',
  plugins: [react()],
  build: { outDir: resolve('dist/private-planning'), emptyOutDir: true },
});
