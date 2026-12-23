import { defineConfig } from '@playwright/test';

const rawPort = process.env.TEXURE_VERIFY_PORT || '4175';
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1024 || port > 65435) {
  throw new Error('TEXURE_VERIFY_PORT must be an integer between 1024 and 65435.');
}

const baseURL = `http://127.0.0.1:${port}`;
// Sharing is off in a normal build, so its tests use an editor of their own that has it on.
const sharingPort = port + 100;
const sharingURL = `http://127.0.0.1:${sharingPort}`;
const sharingTests = /[\\/](?:sharing|shared-project-pdf)\.e2e\.js$/;
const env = { BASE_PATH: '/', VITE_ENABLE_REMOTE_COMPILER: 'false', VITE_ENABLE_RTEX: 'false', VITE_STATIC_PAGES: 'false' };
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './tests/e2e/editor',
  testMatch: '**/*.e2e.js',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    baseURL,
    browserName: 'chromium',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1'],
    },
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 900 },
    screenshot: 'on',
    trace: 'on',
  },
  projects: [
    { name: 'editor', testIgnore: sharingTests },
    { name: 'sharing', testMatch: sharingTests, use: { baseURL: sharingURL } },
  ],
  webServer: [{
    command: `npm run dev -- --host 127.0.0.1 --strictPort --port ${port}`,
    url: baseURL,
    timeout: 12 * 60 * 1000,
    reuseExistingServer: false,
    env: { ...env, VITE_ENABLE_SHARING: 'false' },
  }, {
    command: `npx vite --host 127.0.0.1 --strictPort --port ${sharingPort}`,
    url: sharingURL,
    timeout: 60 * 1000,
    reuseExistingServer: false,
    env: { ...env, VITE_ENABLE_SHARING: 'true' },
  }],
});
