import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney';
import { inspectPdf, pdfLines } from '../../support/pdf';

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const toEnd = page => source(page).evaluate(field => { field.focus(); field.setSelectionRange(field.value.length, field.value.length); });
const visual = page => page.getByRole('textbox', { name: 'Visual editor' });
const pane = page => page.getByRole('region', { name: 'Project PDF preview' });
const documentWith = (body, preamble = '') => '\\documentclass{article}\n' + preamble + '\\begin{document}\n' + body + '\n\\end{document}\n';
const text = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });

async function open(page, files) {
  await page.getByLabel('Import project files').setInputFiles(files.map(([name, content]) =>
    typeof content === 'string' ? text(name, content) : { name, mimeType: 'application/octet-stream', buffer: content }));
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this browser' })).toBeVisible();
}
async function startExport(page) {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
}
async function exportPdf(page) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 140_000 }), startExport(page)]);
  const bytes = await readFile(await download.path());
  return { name: download.suggestedFilename(), bytes, words: pdfLines(bytes).map(line => line.text).join(' ') };
}

test.beforeEach(async ({ page, context, baseURL }) => {
  test.setTimeout(180_000);
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  await expect(source(page)).toBeVisible();
});

test('Export PDF downloads the project as it was when chosen, while the user goes on writing', async ({ page }) => {
  await open(page, [['thesis.tex', documentWith('\\input{one}')], ['one.tex', 'ChapterMarker.\n']]);
  await page.getByRole('button', { name: 'one.tex', exact: true }).click();
  await expect(source(page)).toHaveValue('ChapterMarker.\n');
  const download = page.waitForEvent('download', { timeout: 140_000 });
  await startExport(page);
  await expect(page.getByText(/^Exporting PDF:/)).toBeVisible();
  await visual(page).getByText('ChapterMarker.').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' LaterMarker.');
  await expect(source(page)).toHaveValue('ChapterMarker. LaterMarker.\n');
  const file = await download;
  expect(file.suggestedFilename()).toBe('thesis.pdf');
  const words = pdfLines(await readFile(await file.path())).map(line => line.text).join(' ');
  expect(words).toContain('ChapterMarker');
  expect(words).not.toContain('LaterMarker');
  await expect(pane(page)).toHaveCount(0);
  expect((await exportPdf(page)).words).toContain('LaterMarker');
});

test('a project compiles code blocks, diagrams and columns that only a chapter uses', async ({ page }) => {
  await open(page, [
    ['main.tex', documentWith('RootMarker\n\n\\input{one}', '\\usepackage{graphicx,minted}\n\\setminted{linenos}\n')],
    ['one.tex', '\\begin{minted}{rust}\nfn code_marker() {}\n\\end{minted}\n\n\\colorbox{transparent}{PlainMarker}\n\n' +
      '\\begin{tikzpicture}\\node {DrawMarker};\\end{tikzpicture}\n\n\\begin{multicols}{2}\nLeftMarker\n\nRightMarker\n\\end{multicols}\n'],
  ]);
  const { words } = await exportPdf(page);
  for (const marker of ['RootMarker', 'PlainMarker', 'DrawMarker', 'LeftMarker', 'RightMarker']) expect(words).toContain(marker);
  await expect(source(page)).toHaveValue(/\{graphicx,minted\}/);
});

test('a file without a preamble exports as a document, and an empty or broken one says what is wrong', async ({ page }) => {
  await open(page, [['main.tex', 'NoteMarker with a \\href{https://example.org}{link}.\n']]);
  const { name, words } = await exportPdf(page);
  expect(name).toBe('main.pdf');
  expect(words).toContain('NoteMarker');
  await expect(source(page)).toHaveValue('NoteMarker with a \\href{https://example.org}{link}.\n');

  await source(page).fill('% only a comment\n');
  await startExport(page);
  await expect(pane(page).getByRole('alert')).toContainText('main.tex has no text yet');
  await source(page).fill(documentWith('\\nosuchcommand'));
  await expect(pane(page)).toHaveCount(0);
  await startExport(page);
  await expect(pane(page).getByRole('alert')).toContainText('compilation failed', { timeout: 60_000 });
  await expect(pane(page).getByText(/Undefined control sequence/)).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();

  // The log belongs to text that is gone by the time the build fails, so a message has to say it.
  await startExport(page);
  await toEnd(page);
  await page.keyboard.type('% more');
  await expect(page.getByRole('alert')).toContainText('The PDF was not exported', { timeout: 60_000 });
  await page.keyboard.type(' and more');
  await expect(page.getByRole('alert')).toContainText('The PDF was not exported');
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await source(page).fill(documentWith(''));
  await startExport(page);
  await expect(pane(page).getByRole('alert')).toContainText('no text to print yet', { timeout: 60_000 });
});

test('a preview says why it did not open when the project changed in the meantime', async ({ page }) => {
  await open(page, [['main.tex', documentWith('PreviewMarker')]]);
  await page.getByRole('button', { name: 'Preview PDF' }).click();
  await toEnd(page);
  await page.keyboard.type('% more');
  await expect(page.getByRole('alert')).toContainText('The project changed while its preview was being made', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Preview PDF' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible({ timeout: 60_000 });
});

test('minted prints code from macros, files, floats and tables as it is, and options it cannot follow do no harm', async ({ page }) => {
  await open(page, [
    ['a.py', 'hidden_marker\nfile_marker = "ü"\n'],
    ['main.tex', documentWith(String.raw`
\begin{listing}
\begin{minted}[linenos,breaklines,bgcolor=gray]{python}
print("BlockMarker", {1: 2}) # 50% $x$
\end{minted}
\caption{CaptionMarker}
\end{listing}
See \py{macro_marker}, \mintinline{c}|a{b<<%|.\footnote{\mintinline{c}{note_marker}}

\begin{tabular}{l}\mintinline{c}|cell&marker|\end{tabular}

\begin{pythoncode}
wrapped_marker
\end{pythoncode}
\inputminted[firstline=2]{python}{a.py}
\listoflistings`, String.raw`\usepackage[cache=false]{minted}
\newcommand{\py}[1]{\mintinline{python}{#1}}
\newminted{python}{fontsize=\small}
\setminted[python]{autogobble}
\usemintedstyle{friendly}
`)],
  ]);
  const words = (await exportPdf(page)).words.replaceAll(' ', '');
  for (const marker of ['print("BlockMarker",{1:2})#50%$x$', 'CaptionMarker', 'macro_marker', 'a{b<<%', 'note_marker', 'cell&marker', 'wrapped_marker', 'file_marker']) {
    expect(words).toContain(marker);
  }
  expect(words).not.toMatch(/hidden_marker|#1|autogobble/);
});

test('pictures that pdfLaTeX cannot read are part of the PDF', async ({ page }) => {
  const drawn = await page.evaluate(() => ['image/webp', 'image/png'].map(type => {
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 20;
    canvas.getContext('2d').fillRect(0, 0, 40, 20);
    return canvas.toDataURL(type).split(',')[1];
  }));
  const [webp, png] = drawn.map(data => Buffer.from(data, 'base64'));
  const names = ['photo.webp', 'mislabelled.png', 'other.jpg', 'png.webp', 'drawing.svg', 'dot.gif', 'photo'];
  await open(page, [
    ['main.tex', documentWith(names.map(name => '\\includegraphics[width=2cm]{' + name + '}').join('\n'), '\\usepackage{graphicx}\n')],
    ['photo.webp', webp], ['mislabelled.png', webp], ['other.jpg', png], ['png.webp', png],
    ['drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>'],
    ['dot.gif', Buffer.from('R0lGODlhAQABAPAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')],
  ]);
  const { bytes } = await exportPdf(page);
  expect(inspectPdf(bytes).text.match(/\/Subtype\s*\/Image\b/g)?.length).toBeGreaterThanOrEqual(6);
});

test('an image inserted into a single document is part of its PDF, and errors still point at the right line', async ({ page, baseURL }) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(documentWith('ImageMarker'));
  await visual(page).getByText('ImageMarker').click();
  await page.getByRole('tab', { name: 'Insert' }).click();
  await page.getByRole('tabpanel', { name: 'Insert' }).getByRole('button', { name: 'Image' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose image file(s)' }).click();
  const webp = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 20;
    canvas.getContext('2d').fillRect(0, 0, 40, 20);
    return canvas.toDataURL('image/webp').split(',')[1];
  });
  await (await chooser).setFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from(webp, 'base64') });
  await expect(source(page)).toHaveValue(/texure-image:/);
  const { bytes, words } = await exportPdf(page);
  expect(words).toContain('ImageMarker');
  expect(inspectPdf(bytes).text).toMatch(/\/Subtype\s*\/Image\b/);

  const broken = (await source(page).inputValue()).replace('\\end{document}', '\\nosuchcommand\n\\end{document}');
  await source(page).fill(broken);
  const line = broken.slice(0, broken.indexOf('\\nosuchcommand')).split('\n').length;
  page.once('dialog', dialog => dialog.accept());
  await startExport(page);
  await expect(page.getByText('l.' + line + ' \\nosuchcommand').first()).toBeVisible({ timeout: 60_000 });
});
