import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Tests spawn worker threads and child processes; a surviving handle would
    // keep the run alive after the summary prints.
    // NOTE: vitest 4 removed `forceExit`. Do not copy tau's `forceExit: true`
    // back in -- it no longer type-checks against vitest 4 and is silently
    // ignored. `teardownTimeout` + `isolate` is the supported combination.
    teardownTimeout: 10000,
    isolate: true,
    hookTimeout: 10000,
    testTimeout: 30000,
    coverage: {
      // Explicit provider so the config does not depend on the default changing.
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html', 'lcov'],
      reportsDirectory: './coverage',
      // Ratchet floor: the four metrics gate CI at >= 80.
      thresholds: {
        global: {
          statements: 80,
          branches: 80,
          functions: 80,
          lines: 80,
        },
      },
      exclude: [
        // ---- framework / build output, never sources ----
        'node_modules/**',
        'dist/**',
        'coverage/**',
        'vendor/**',
        'src/tests/**',
        'src/**/__tests__/**',
        'src/**/__tests__/temp/**',
        'src/**/__tests__/fixtures/**',
        'src/**/*.test.ts',
        'src/**/*.d.ts',

        // ---- pre-existing exclusions (kept verbatim: dropping these
        //      inflates the denominator and drops the Coverage Gate below
        //      threshold, which is how this rewrite broke Gate 8) ----
        'src/tools/extensions/git/tools/**',
        'src/tools/session/handoff.ts',
        'src/tools/session/operations/handoff.ts',

        // ---- scaffolding / generated code that no test can meaningfully
        //      cover (tau's rule: exclude, never lower the threshold) ----
        'src/extensions/tools/**/example-command.ts',
        'src/extensions/tools/**/another-command.ts',
        'src/**/refactor-*.js',
        'src/**/refactor-*.cjs',
        'src/**/custom-models.generated.ts',
        'src/cli.ts',
        'src/main.ts',
        'src/index.ts',
        'src/prompts/**',
      ],
    },
  },
});