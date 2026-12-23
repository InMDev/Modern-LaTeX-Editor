import { useState } from 'react';
import { ENABLE_REMOTE_COMPILER } from '../../constants/flags';

export const COMPILER_NOTICE_URL = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}THIRD-PARTY-COMPILER.txt`;

const COMPILER_MODE_KEY = 'texure.compilerMode';

export const resolveInitialCompilerMode = () => {
  let stored = null;
  try { stored = localStorage.getItem(COMPILER_MODE_KEY); } catch { /* storage unavailable */ }
  if (ENABLE_REMOTE_COMPILER && stored === 'remote') return 'remote';
  // Forget a compiler that is gone, so turning the remote one on later does not bring back an old choice.
  if (stored === 'local' || stored === 'remote') {
    try { localStorage.setItem(COMPILER_MODE_KEY, 'wasm'); } catch { /* storage unavailable */ }
  }
  return 'wasm';
};

export function useCompilerPreferences() {
  const [compilerMode, setCompilerMode] = useState(resolveInitialCompilerMode);

  const selectCompilerMode = (mode) => {
    setCompilerMode(mode);
    try { localStorage.setItem(COMPILER_MODE_KEY, mode); } catch { /* storage unavailable */ }
  };

  return { compilerMode, selectCompilerMode };
}
