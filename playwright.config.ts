import { defineConfig } from '@playwright/test';

const baseURL = `http://127.0.0.1:${Number(process.env.PLAYWRIGHT_PORT ?? 4173)}`;

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  // Retry once on CI to absorb transient shared-runner jitter while keeping
  // local runs strict so flakes surface immediately during development.
  retries: process.env.CI ? 1 : 0,
  // Keep journey names, durations and named steps in the job log even if the
  // artifact service cannot accept a failure trace. On CI, also emit GitHub
  // annotations so flaky retries and failures remain visible in the run UI.
  reporter: process.env.CI
    ? [['list', { printSteps: true }], ['github']]
    : [['list', { printSteps: true }]],
  // Hosted runners render WebGL in software; multi-gesture journeys and cold
  // auth/DB round-trips need more headroom on CI while keeping local limits tight.
  timeout: process.env.CI ? 120_000 : 30_000,
  expect: {
    timeout: process.env.CI ? 15_000 : 5_000,
  },
  use: { baseURL, locale: 'de-DE', trace: 'retain-on-failure' },
  webServer: process.env.WORKBENCH_LOCAL_BUILD ? undefined : {
    command: 'node --import tsx tests/helpers/browser-server.ts',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
