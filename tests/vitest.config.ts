// The TypeScript side of the playground, tested in Node: $lib is mapped to src/lib.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: [{ find: '$lib', replacement: here('../src/lib') }] },
  test: {
    include: ['tests/**/*.test.ts'],
    root: here('..'),
    environment: 'node',
    testTimeout: 120_000
  }
});
