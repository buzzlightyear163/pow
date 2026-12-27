import { defineConfig } from 'vite';

// base './' keeps every asset path relative, so the built site works on Vercel
// and as a static preview.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2020' },
  worker: { format: 'es' },
});
