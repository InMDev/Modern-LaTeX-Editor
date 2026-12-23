import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { enter, observe, share, withService } from '../../support/sharingJourney.js';
import { inspectPdf, pdfLines } from '../../support/pdf.js';

const root = String.raw`\documentclass{article}
\usepackage{tikz}
\begin{document}
\input{chapters/results}
\bibliographystyle{plain}
\bibliography{library/refs}
\end{document}`;
const chapter = String.raw`ChapterMarker cites \cite{sample}.

\begin{tikzpicture}
\node[draw] at (0,0) {DiagramMarker};
\draw (0,-1) rectangle (2,-2);
\end{tikzpicture}`;
const bib = '@book{sample, author={June Reed}, title={Copper Ledger}, publisher={Example Press}, year={2025}}\n';

test('a live-room bibliography edit reaches a native PDF with an included chapter and TikZ diagram', async ({ page, context, browser, baseURL }, info) => {
  test.setTimeout(180_000);
  await withService(baseURL, async service => {
    const owner = await observe(page, context, baseURL, service);
    const peer = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const reader = await peer.newPage();
      const remote = await observe(reader, peer, baseURL, service);
      const folder = info.outputPath('GroupPaper');
      await Promise.all(['paper/chapters', 'paper/library'].map(path => mkdir(join(folder, path), { recursive: true })));
      await Promise.all([
        writeFile(join(folder, 'paper/main.tex'), root),
        writeFile(join(folder, 'paper/chapters/results.tex'), chapter),
        writeFile(join(folder, 'paper/library/refs.bib'), bib),
      ]);
      await page.goto(new URL('?mode=project', baseURL).href);
      await page.getByLabel('Import project folder').setInputFiles(folder);
      await expect(page.getByRole('heading', { name: 'GroupPaper' })).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Root TeX file' })).toHaveValue('paper/main.tex');
      const link = await share(page, 'Share project', 'Create live room', service, owner, baseURL);
      await page.keyboard.press('Escape');
      await enter(reader, link, 'Join live room', remote);

      const shared = reader.getByRole('textbox', { name: 'Shared source' });
      await reader.getByRole('combobox', { name: 'Project file' }).selectOption('paper/library/refs.bib');
      await expect(shared).toHaveValue(bib);
      await shared.fill(bib.replace('Copper Ledger', 'Cobalt Ledger'));
      await expect(reader.getByRole('status')).toHaveText('Synced');
      await reader.getByRole('button', { name: 'Preview PDF' }).click();
      const preview = reader.locator('iframe[title="Shared project PDF"]');
      await expect(preview).toHaveAttribute('src', /^blob:/, { timeout: 120_000 });
      const saved = reader.waitForEvent('download');
      await preview.evaluate(iframe => Object.assign(document.createElement('a'), { href: iframe.src, download: 'shared-project.pdf' }).click());
      const pdf = info.outputPath('shared-project.pdf');
      await (await saved).saveAs(pdf);
      const bytes = await readFile(pdf);
      expect(inspectPdf(bytes)).toMatchObject({ header: '%PDF-', hasEof: true, hasPage: true });
      const lines = pdfLines(bytes).map(line => line.text);
      await writeFile(info.outputPath('pdf-text.json'), JSON.stringify(lines));
      const text = lines.join('').replace(/\s+/g, '');
      expect(text).toContain('ChapterMarkercites[1]');
      expect(text).toContain('DiagramMarker');
      expect(text).toContain('CobaltLedger');
      expect(text).not.toContain('CopperLedger');

      // Reload the publisher's independent project from its own IndexedDB workspace.
      await page.reload();
      await page.getByRole('button', { name: 'paper/library/refs.bib', exact: true }).click();
      const original = page.getByRole('textbox', { name: 'LaTeX source' });
      await expect(original).toHaveValue(bib);
      await page.getByRole('button', { name: 'paper/chapters/results.tex', exact: true }).click();
      await expect(original).toHaveValue(chapter);
      await page.getByRole('button', { name: 'paper/main.tex', exact: true }).click();
      await expect(original).toHaveValue(root);
    } finally { await peer.close(); }
  });
});
