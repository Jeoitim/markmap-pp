import { fileURLToPath, URL } from 'node:url';
import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  'packages/*',
  {
    test: {
      name: 'markmap-plus-plus-web',
      root: './apps/web',
      include: ['src/**/*.test.{ts,tsx}'],
      environment: 'node',
    },
    resolve: {
      alias: {
        'markmap-plus': fileURLToPath(
          new URL('./node_modules/markmap-plus/dist/index.js', import.meta.url),
        ),
        'markmap-view-plus': fileURLToPath(
          new URL('./packages/markmap-view-plus/src/index.ts', import.meta.url),
        ),
      },
    },
  },
]);
