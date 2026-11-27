import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['js/**/*.test.js', 'server/**/*.test.js'],
    coverage: {
      include: ['server/**/*.mjs'],
      reporter: ['text', 'json-summary'],
    },
  },
});
