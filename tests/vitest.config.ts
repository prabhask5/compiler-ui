// The TypeScript side of the playground, tested in Node; #lib resolves through package.json.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    root: here('..'),
    environment: 'node',
    testTimeout: 120_000
  }
});
