import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    // Excluye los worktrees de git (p. ej. .claude/worktrees/**): si no,
    // Vitest corre los mismos tests dos veces contra la misma base de datos.
    exclude: [...configDefaults.exclude, '**/.claude/worktrees/**'],
    // Las pruebas comparten una única base de datos con la restricción de
    // "una sola jornada abierta", así que deben correr de a una.
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
    isolate: false,
  },
});
