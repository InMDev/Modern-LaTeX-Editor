import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import contentSecurityPolicy from './scripts/csp.js'

export default defineConfig(({ mode }) => {
  // The same values as the editor gets, so the proxy exists exactly when the editor offers the remote compiler.
  const env = loadEnv(mode, process.cwd());
  const enableRemoteCompiler = env.VITE_ENABLE_REMOTE_COMPILER === 'true';
  const enableRtex = env.VITE_ENABLE_RTEX === 'true';
  const proxy = {};
  if (enableRemoteCompiler) {
    proxy['/api/latexonline'] = {
      target: 'https://latexonline.cc',
      changeOrigin: true,
      secure: true,
      rewrite: (path) => path.replace(/^\/api\/latexonline/, ''),
    };
  }
  if (enableRemoteCompiler && enableRtex) {
    proxy['/api/rtex'] = {
      target: 'https://rtex.probably.rocks',
      changeOrigin: true,
      secure: true,
      rewrite: (path) => path.replace(/^\/api\/rtex/, ''),
    };
  }

  return {
    base: process.env.BASE_PATH || '/',
    plugins: [react(), contentSecurityPolicy()],
    server: {
      proxy,
    },
  };
})
