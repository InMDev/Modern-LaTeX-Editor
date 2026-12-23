import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  resolveInitialCompilerMode,
  useCompilerPreferences,
} from '../../../src/features/compiler/useCompilerPreferences.js';

const MODE_KEY = 'texure.compilerMode';

// The flags are read at module load, so a fresh copy is needed per env.
// Only plain functions are used from it: a re-imported React would break hooks.
const importWithEnv = async (env) => {
  vi.resetModules();
  Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
  return import('../../../src/features/compiler/useCompilerPreferences.js');
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('resolveInitialCompilerMode', () => {
  it('defaults to wasm when nothing is stored', () => {
    expect(resolveInitialCompilerMode()).toBe('wasm');
    expect(localStorage.getItem(MODE_KEY)).toBeNull();
  });

  it.each(['local', 'remote'])('replaces a saved %s mode with wasm', (mode) => {
    localStorage.setItem(MODE_KEY, mode);
    expect(resolveInitialCompilerMode()).toBe('wasm');
    expect(localStorage.getItem(MODE_KEY)).toBe('wasm');
  });

  it('still returns wasm when the replacement cannot be written', () => {
    localStorage.setItem(MODE_KEY, 'remote');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(resolveInitialCompilerMode()).toBe('wasm');
    expect(localStorage.getItem(MODE_KEY)).toBe('remote');
  });

  it('falls back to wasm for an unknown saved mode without rewriting it', () => {
    localStorage.setItem(MODE_KEY, 'bogus');
    expect(resolveInitialCompilerMode()).toBe('wasm');
    expect(localStorage.getItem(MODE_KEY)).toBe('bogus');
  });

  it('defaults to wasm when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(resolveInitialCompilerMode()).toBe('wasm');
  });
});

describe('resolveInitialCompilerMode with the remote compiler turned on', () => {
  it.each([['remote', 'remote'], ['wasm', 'wasm'], ['local', 'wasm']])('resolves a saved %s mode to %s', async (saved, mode) => {
    const mod = await importWithEnv({ VITE_ENABLE_REMOTE_COMPILER: 'true' });
    localStorage.setItem(MODE_KEY, saved);
    expect(mod.resolveInitialCompilerMode()).toBe(mode);
    expect(localStorage.getItem(MODE_KEY)).toBe(mode);
  });

  it('stays off in the static Pages build', async () => {
    const mod = await importWithEnv({ VITE_ENABLE_REMOTE_COMPILER: 'true', VITE_STATIC_PAGES: 'true' });
    localStorage.setItem(MODE_KEY, 'remote');
    expect(mod.resolveInitialCompilerMode()).toBe('wasm');
  });
});

describe('COMPILER_NOTICE_URL', () => {
  it.each([
    ['/', '/THIRD-PARTY-COMPILER.txt'],
    ['/texure', '/texure/THIRD-PARTY-COMPILER.txt'],
    ['/texure/', '/texure/THIRD-PARTY-COMPILER.txt'],
  ])('resolves against BASE_URL %s', async (base, expected) => {
    const mod = await importWithEnv({ BASE_URL: base });
    expect(mod.COMPILER_NOTICE_URL).toBe(expected);
  });
});

describe('useCompilerPreferences', () => {
  it('persists a selected mode', () => {
    const { result } = renderHook(() => useCompilerPreferences());
    expect(result.current.compilerMode).toBe('wasm');
    act(() => result.current.selectCompilerMode('remote'));
    expect(result.current.compilerMode).toBe('remote');
    expect(localStorage.getItem(MODE_KEY)).toBe('remote');
  });

  it('still updates state when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useCompilerPreferences());
    act(() => result.current.selectCompilerMode('remote'));
    expect(result.current.compilerMode).toBe('remote');
    expect(localStorage.getItem(MODE_KEY)).toBeNull();
  });
});
