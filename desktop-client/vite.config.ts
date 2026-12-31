import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    'import.meta.env.VITE_FLUXA_API_URL': JSON.stringify(
      process.env.VITE_FLUXA_API_URL || process.env.FLUXA_API_URL || 'https://fluxa16.vercel.app'
    ),
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src/renderer'),
    },
  },
});
