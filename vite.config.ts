import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:3200', '/login': 'http://127.0.0.1:3200' } },
  test: { root: '.', include: ['tests/**/*.test.{ts,tsx}'] },
});
