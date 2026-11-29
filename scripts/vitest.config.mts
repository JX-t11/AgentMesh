import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.mjs'],
    coverage: {
      provider: 'v8',
      include: ['ops/**/*.mjs', 'e2e/model-fixture.mjs'],
      all: false,
      exclude: ['**/*.test.mjs'],
      reporter: ['text', 'lcov'],
    },
  },
});
