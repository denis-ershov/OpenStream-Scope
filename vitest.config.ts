import { defineConfig } from 'vitest/config';

/**
 * Конфигурация тестового раннера Vitest с окружением happy-dom.
 */
export default defineConfig({
  test: {
    environment: 'happy-dom',
    globals: true,
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
