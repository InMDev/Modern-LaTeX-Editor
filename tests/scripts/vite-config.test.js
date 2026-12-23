// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import config from '../../vite.config.js';

// A folder of its own, so that the .env.local of whoever runs the tests does not count.
let folder;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'texure-vite-config-'));
  vi.spyOn(process, 'cwd').mockReturnValue(folder);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true });
});

const forwarded = () => Object.keys(config({ mode: 'development' }).server.proxy);

it.each([
  [undefined, undefined, []],
  ['false', 'true', []],
  ['true', undefined, ['/api/latexonline']],
  ['true', 'true', ['/api/latexonline', '/api/rtex']],
])('with remote compiler %s and RTeX %s the server forwards %j', (remote, rtex, paths) => {
  vi.stubEnv('VITE_ENABLE_REMOTE_COMPILER', remote);
  vi.stubEnv('VITE_ENABLE_RTEX', rtex);
  expect(forwarded()).toEqual(paths);
});

it('reads .env.local as the editor does, and the environment wins', () => {
  vi.stubEnv('VITE_ENABLE_REMOTE_COMPILER', undefined);
  vi.stubEnv('VITE_ENABLE_RTEX', undefined);
  writeFileSync(join(folder, '.env.local'), 'VITE_ENABLE_REMOTE_COMPILER=true\n');
  expect(forwarded()).toEqual(['/api/latexonline']);
  vi.stubEnv('VITE_ENABLE_REMOTE_COMPILER', 'false');
  expect(forwarded()).toEqual([]);
});
