import { defineConfig } from '@playwright/test';
import { createServer } from 'node:net';

const rawBasePath = process.env.BASE_PATH || '/Modern-LaTeX-Editor/';
const basePath = rawBasePath.endsWith('/') ? rawBasePath : `${rawBasePath}/`;
if (!basePath.startsWith('/') || basePath === '/') {
  throw new Error('BASE_PATH must be an absolute subpath such as /Modern-LaTeX-Editor/.');
}

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.unref();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

// Workers re-evaluate this config, so the runner's chosen port is shared through the environment.
if (!process.env.TEXURE_PAGES_PORT) process.env.TEXURE_PAGES_PORT = String(await freePort());
const port = Number(process.env.TEXURE_PAGES_PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('TEXURE_PAGES_PORT must be an integer between 1024 and 65535.');
}
process.env.TEXURE_PAGES_BASE_PATH = basePath;

const origin = `http://127.0.0.1:${port}`;
const appURL = `${origin}${basePath}`;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './tests/e2e/pages',
  testMatch: '**/*.e2e.js',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results-pages',
  timeout: 20 * 60 * 1000,
  expect: { timeout: 30000 },
  use: {
    baseURL: appURL,
    browserName: 'chromium',
    headless: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1'],
    },
    serviceWorkers: 'block',
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 30000,
    navigationTimeout: 60000,
    screenshot: 'on',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview:pages',
    url: appURL,
    timeout: 60000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PORT: String(port),
      BASE_PATH: basePath,
    },
  },
});
