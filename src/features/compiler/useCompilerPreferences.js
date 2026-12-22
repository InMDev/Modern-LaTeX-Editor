import { useState } from 'react';

// GitHub Pages is static hosting: there is no /api proxy, so the browser compiler replaces the remote one.
export const STATIC_PAGES = import.meta.env.VITE_STATIC_PAGES === 'true';
export const COMPILER_NOTICE_URL = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}THIRD-PARTY-COMPILER.txt`;

const COMPILER_MODE_KEY = 'texure.compilerMode';
const LOCAL_COMPILER_URL_KEY = 'texure.localCompilerUrl';
export const DEFAULT_LOCAL_COMPILER_URL = 'http://localhost:5001';

export const resolveInitialCompilerMode = () => {
  let stored = null;
  try { stored = localStorage.getItem(COMPILER_MODE_KEY); } catch { /* storage unavailable */ }
  if (stored === 'local' || stored === 'wasm') return stored;
  if (!STATIC_PAGES && stored === 'remote') return 'remote';
  if (stored === 'remote') {
    try { localStorage.setItem(COMPILER_MODE_KEY, 'wasm'); } catch { /* storage unavailable */ }
  }
  return 'wasm';
};

const resolveInitialLocalCompilerUrl = () => {
  try {
    return localStorage.getItem(LOCAL_COMPILER_URL_KEY) || DEFAULT_LOCAL_COMPILER_URL;
  } catch {
    return DEFAULT_LOCAL_COMPILER_URL;
  }
};

export function useCompilerPreferences() {
  const [compilerMode, setCompilerMode] = useState(resolveInitialCompilerMode);
  const [localCompilerUrl, setLocalCompilerUrl] = useState(resolveInitialLocalCompilerUrl);

  const selectCompilerMode = (mode) => {
    setCompilerMode(mode);
    try { localStorage.setItem(COMPILER_MODE_KEY, mode); } catch { /* storage unavailable */ }
  };

  const changeLocalCompilerUrl = (url) => {
    setLocalCompilerUrl(url);
    try { localStorage.setItem(LOCAL_COMPILER_URL_KEY, url); } catch { /* storage unavailable */ }
  };

  return { compilerMode, selectCompilerMode, localCompilerUrl, changeLocalCompilerUrl };
}
