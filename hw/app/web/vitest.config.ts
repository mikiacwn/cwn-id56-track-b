import { defineConfig } from 'vitest/config';

// rules.test.ts ใช้ node:test (รันด้วย `node --test lib/rules.test.ts`) จึงไม่ให้ vitest เก็บ
export default defineConfig({
  test: { include: ['lib/**/*.test.ts'], exclude: ['lib/rules.test.ts', 'node_modules/**'] },
});
