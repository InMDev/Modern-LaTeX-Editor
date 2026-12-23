import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { inspectPdf } from './pdf.js';

export function policyJourneys(test) {
  test('loading, editing and exporting stay on the site, and the page blocks outside connections and injected scripts', async ({ page, context, baseURL }, info) => {
    test.setTimeout(240_000);
    const outside = [], violations = [];
    context.on('request', request => {
      const url = new URL(request.url());
      if (/^http/.test(url.protocol) && url.origin !== new URL(baseURL).origin) outside.push(url.href);
    });
    await page.exposeFunction('reportViolation', violation => violations.push(violation));
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event =>
      window.reportViolation(event.effectiveDirective + ' ' + event.blockedURI)));
    await page.goto('?mode=document');
    await page.getByRole('textbox', { name: 'LaTeX source', exact: true }).fill(
      '\\documentclass{article}\n\\begin{document}\nCafé \\texttt{code} $a^2$\n\\end{document}');
    await expect(page.locator('.latex-render-visual-editor .katex')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() => [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family.replaceAll('"', '')));
    expect(loaded).toEqual(expect.arrayContaining(['Source Serif Pro', 'Source Code Pro']));
    const download = page.waitForEvent('download', { timeout: 180_000 });
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
    const file = info.outputPath('policy.pdf');
    await (await download).saveAs(file);
    expect(inspectPdf(await readFile(file)).hasPage).toBe(true);
    expect(outside).toEqual([]);
    expect(violations).toEqual([]);

    expect(await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.injected = true';
      document.head.append(script);
      return fetch('https://example.com').then(() => 'connected', () => window.injected ? 'script ran' : 'blocked');
    })).toBe('blocked');
    await expect.poll(() => violations.sort()).toEqual(['connect-src https://example.com/', 'script-src-elem inline']);
    expect(outside).toEqual([]);
  });
}
