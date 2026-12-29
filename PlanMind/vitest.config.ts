import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { 'react-native': fileURLToPath(new URL('apps/app/test/rn-stub.ts', import.meta.url)), 'expo-crypto': fileURLToPath(new URL('apps/app/test/crypto-stub.ts', import.meta.url)) } },
  test: { include: ['packages/core/test/**/*.test.ts', 'apps/app/test/**/*.test.ts'], setupFiles: ['packages/core/test/people.setup.ts'] },
});
