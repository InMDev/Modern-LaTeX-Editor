import { createHash } from 'node:crypto';

const inlineScriptHashes = html => [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g)]
  .map(([, code]) => ` 'sha256-${createHash('sha256').update(code).digest('base64')}'`).join('');

// Static hosting such as GitHub Pages cannot send the policy as a header, so it is the first tag in <head>.
export default function contentSecurityPolicy() {
  let dev, sharing;
  return {
    name: 'texure-csp',
    // Small fonts stay files: inlined, they add to every visit and need `data:` in font-src.
    config: () => ({ build: { assetsInlineLimit: 0 } }),
    configResolved({ command, env }) {
      dev = command === 'serve';
      sharing = env.VITE_ENABLE_SHARING === 'true';
    },
    transformIndexHtml: {
      order: 'post',
      handler: html => [{
        tag: 'meta',
        injectTo: 'head-prepend',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: [
            "default-src 'none'",
            // The dev server adds an inline script for React refresh and waits for a restart in a blob worker.
            `script-src 'self'${dev ? inlineScriptHashes(html) : ''}`,
            `worker-src 'self'${dev ? ' blob:' : ''}`,
            "style-src 'self' 'unsafe-inline'",
            "font-src 'self'",
            // Open to the web on purpose: remote images load only after a click, and a policy cannot depend on a click.
            "img-src 'self' data: blob: https: http:",
            // Sharing sends to a service that the user enters; `serviceURL` in sharedProject.js has the same limits.
            `connect-src 'self'${sharing ? ' https: http://localhost:* http://127.0.0.1:*' : ''}`,
            'frame-src blob:',
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; '),
        },
      }],
    },
  };
}
