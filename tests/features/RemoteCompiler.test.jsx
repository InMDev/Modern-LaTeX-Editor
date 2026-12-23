import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import LiveLatexEditor from '../../src/App.jsx';
import { compileLatexInBrowser } from '../../src/lib/browserCompiler';

// The flag is read when the editor loads, so it is set before the imports above run.
vi.hoisted(() => vi.stubEnv('VITE_ENABLE_REMOTE_COMPILER', 'true'));
vi.mock('../../src/lib/browserCompiler', () => ({ compileLatexInBrowser: vi.fn(), BROWSER_COMPILER_FIRST_LOAD_MB: 238 }));

beforeEach(() => {
  localStorage.clear();
  global.fetch = vi.fn();
  global.alert = vi.fn();
});
afterAll(() => vi.unstubAllEnvs());

const openMenu = async () => fireEvent.click(await screen.findByRole('button', { name: /file/i }));

it('offers and remembers the remote compiler when the build turns it on, but never a local one', async () => {
  const { unmount } = render(<LiveLatexEditor />);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: /settings/i }));
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.getByRole('radio', { name: /In-Browser WASM/ }).checked).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /Remote Server/ }));
  unmount();

  render(<LiveLatexEditor />);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: /settings/i }));
  expect(screen.getByRole('radio', { name: /Remote Server/ }).checked).toBe(true);
});

it('exports through latexonline.cc, and leaves RTeX alone without its own flag', async () => {
  localStorage.setItem('texure.compilerMode', 'remote');
  global.fetch.mockResolvedValue({ ok: false, headers: { get: () => 'text/plain' }, text: async () => 'remote said no' });
  render(<LiveLatexEditor />);
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: /export pdf/i }));
  await waitFor(() => expect(screen.getByText('remote said no')).toBeTruthy());
  expect(global.fetch).toHaveBeenCalledOnce();
  expect(global.fetch.mock.calls[0][0]).toMatch(/^\/api\/latexonline\/compile\?text=%5Cdocumentclass/);
  expect(compileLatexInBrowser).not.toHaveBeenCalled();
});
