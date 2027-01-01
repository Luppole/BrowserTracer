import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths, so the build works at any address, including GitHub Pages.
  base: './',
  build: { target: 'es2023' },
  test: { include: ['tests/**/*.test.ts'] },
});
