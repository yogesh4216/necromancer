import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['services/**/*.test.ts', 'apps/web/lib/**/*.test.ts', 'scripts/**/*.test.mts'],
    environment: 'node',
  },
});
