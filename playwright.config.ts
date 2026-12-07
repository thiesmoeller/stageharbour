import { defineConfig } from '@playwright/test';

const baseURL = `http://127.0.0.1:${Number(process.env.PLAYWRIGHT_PORT ?? 4173)}`;

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  // Keep journey names, durations and named steps in the job log even if the
  // artifact service cannot accept a failure trace.
  reporter: [['list', { printSteps: true }]],
  // Hosted runners render WebGL in software; multi-gesture journeys need more
  // total time. Keep individual assertion deadlines and local limits unchanged.
  timeout: process.env.CI ? 120_000 : 30_000,
  use: { baseURL, locale: 'de-DE', trace: 'retain-on-failure' },
  webServer: process.env.WORKBENCH_LOCAL_BUILD ? undefined : {
    command: 'node --import tsx tests/helpers/browser-server.ts',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
