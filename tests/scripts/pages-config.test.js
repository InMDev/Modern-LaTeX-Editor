// @vitest-environment node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const configPath = path.join(repoRoot, 'scripts/pages/config.cjs');

function readConfig(basePath) {
  const env = { ...process.env };
  if (basePath === undefined) delete env.BASE_PATH;
  else env.BASE_PATH = basePath;
  return JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(configPath)})))`], {
    cwd: repoRoot, env, encoding: 'utf8',
  }));
}

describe('shared Pages script paths', () => {
  it('resolves the repository and dist independent of the nested script directory', () => {
    expect(readConfig()).toEqual({
      repoRoot: path.resolve(repoRoot),
      distDir: path.join(repoRoot, 'dist'),
      basePath: '/Modern-LaTeX-Editor/',
    });
  });

  it.each([['/example', '/example/'], ['/example/', '/example/'], ['/', '/']])('normalizes %s', (input, expected) => {
    expect(readConfig(input).basePath).toBe(expected);
  });
});
