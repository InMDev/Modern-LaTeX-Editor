import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  DEFAULT_LOCAL_COMPILER_URL,
  resolveInitialCompilerMode,
  useCompilerPreferences,
} from '../../../src/features/compiler/useCompilerPreferences.js';

const MODE_KEY = 'texure.compilerMode';
const URL_KEY = 'texure.localCompilerUrl';

// STATIC_PAGES is read at module load, so a fresh copy is needed per env.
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

  it.each(['local', 'wasm', 'remote'])('keeps a saved %s mode outside Pages', (mode) => {
    localStorage.setItem(MODE_KEY, mode);
    expect(resolveInitialCompilerMode()).toBe(mode);
    expect(localStorage.getItem(MODE_KEY)).toBe(mode);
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

describe('resolveInitialCompilerMode on static Pages', () => {
  it('exposes STATIC_PAGES from the env', async () => {
    expect((await importWithEnv({ VITE_STATIC_PAGES: 'true' })).STATIC_PAGES).toBe(true);
    expect((await importWithEnv({ VITE_STATIC_PAGES: 'false' })).STATIC_PAGES).toBe(false);
  });

  it('migrates a saved remote mode to wasm', async () => {
    const mod = await importWithEnv({ VITE_STATIC_PAGES: 'true' });
    localStorage.setItem(MODE_KEY, 'remote');
    expect(mod.resolveInitialCompilerMode()).toBe('wasm');
    expect(localStorage.getItem(MODE_KEY)).toBe('wasm');
  });

  it.each(['local', 'wasm'])('keeps a saved %s mode', async (mode) => {
    const mod = await importWithEnv({ VITE_STATIC_PAGES: 'true' });
    localStorage.setItem(MODE_KEY, mode);
    expect(mod.resolveInitialCompilerMode()).toBe(mode);
  });

  it('still returns wasm when the migration write fails', async () => {
    const mod = await importWithEnv({ VITE_STATIC_PAGES: 'true' });
    localStorage.setItem(MODE_KEY, 'remote');
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(mod.resolveInitialCompilerMode()).toBe('wasm');
    expect(setItem).toHaveBeenCalledWith(MODE_KEY, 'wasm');
    expect(localStorage.getItem(MODE_KEY)).toBe('remote');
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
  it('starts with wasm and the default local URL', () => {
    const { result } = renderHook(() => useCompilerPreferences());
    expect(result.current.compilerMode).toBe('wasm');
    expect(result.current.localCompilerUrl).toBe(DEFAULT_LOCAL_COMPILER_URL);
    expect(DEFAULT_LOCAL_COMPILER_URL).toBe('http://localhost:5001');
  });

  it('restores saved mode and local URL', () => {
    localStorage.setItem(MODE_KEY, 'local');
    localStorage.setItem(URL_KEY, 'http://example.test:9000');
    const { result } = renderHook(() => useCompilerPreferences());
    expect(result.current.compilerMode).toBe('local');
    expect(result.current.localCompilerUrl).toBe('http://example.test:9000');
  });

  it('treats an empty saved URL as the default', () => {
    localStorage.setItem(URL_KEY, '');
    const { result } = renderHook(() => useCompilerPreferences());
    expect(result.current.localCompilerUrl).toBe(DEFAULT_LOCAL_COMPILER_URL);
  });

  it('persists mode and URL changes', () => {
    const { result } = renderHook(() => useCompilerPreferences());
    act(() => result.current.selectCompilerMode('remote'));
    act(() => result.current.changeLocalCompilerUrl('http://127.0.0.1:7000'));
    expect(result.current.compilerMode).toBe('remote');
    expect(result.current.localCompilerUrl).toBe('http://127.0.0.1:7000');
    expect(localStorage.getItem(MODE_KEY)).toBe('remote');
    expect(localStorage.getItem(URL_KEY)).toBe('http://127.0.0.1:7000');

    const { result: next } = renderHook(() => useCompilerPreferences());
    expect(next.current.compilerMode).toBe('remote');
    expect(next.current.localCompilerUrl).toBe('http://127.0.0.1:7000');
  });

  it('uses defaults when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { result } = renderHook(() => useCompilerPreferences());
    expect(result.current.compilerMode).toBe('wasm');
    expect(result.current.localCompilerUrl).toBe(DEFAULT_LOCAL_COMPILER_URL);
  });

  it('still updates state when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useCompilerPreferences());
    act(() => result.current.selectCompilerMode('local'));
    act(() => result.current.changeLocalCompilerUrl('http://localhost:6000'));
    expect(result.current.compilerMode).toBe('local');
    expect(result.current.localCompilerUrl).toBe('http://localhost:6000');
    expect(localStorage.getItem(MODE_KEY)).toBeNull();
    expect(localStorage.getItem(URL_KEY)).toBeNull();
  });
});
