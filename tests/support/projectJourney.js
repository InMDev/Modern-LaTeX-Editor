import { expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { blockExternalRequests, readStoredWorkspace } from './documentJourney';
import { inspectPdf, pdfLines } from './pdf';

const rootSource = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
RootMarker
\input{parts/one}
\include{parts/two}
\includegraphics[width=8mm]{../assets/photo.jpg}
\includegraphics[width=8mm]{../assets/pixel.png}
\includegraphics[width=8mm]{../assets/pixel.bmp}
\end{document}`;

export async function runProjectJourney({ page, context, baseURL }, info) {
  info.setTimeout(180_000);
  const blocked = await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  await source.fill('Single document sentinel');
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  const single = await readStoredWorkspace(page, baseURL);
  await page.getByRole('button', { name: 'File menu' }).click();
  const opened = context.waitForEvent('page');
  await page.getByRole('menuitem', { name: /Project mode/ }).click();
  const project = await opened;
  await expect(project.getByRole('heading', { name: 'Untitled project' })).toBeVisible();
  const dir = info.outputPath('Thesis');
  await Promise.all(['paper/parts', 'assets'].map(sub => mkdir(join(dir, sub), { recursive: true })));
  const imageBytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3; canvas.height = 2;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#1259be'; ctx.fillRect(0, 0, 3, 2);
    return ['image/png', 'image/jpeg'].map(type => canvas.toDataURL(type).split(',')[1]);
  });
  const bmp = Buffer.alloc(58);
  bmp.write('BM'); bmp.writeUInt32LE(58, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(1, 18); bmp.writeUInt32LE(1, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp[56] = 255;
  const entries = {
    'paper/thesis.tex': rootSource, 'paper/parts/one.tex': '% untouched\r\nFirstMarker\r\n',
    'paper/parts/two.tex': 'SecondMarker', 'alternate.tex': String.raw`\documentclass{article}\begin{document}Alternate\end{document}`,
    'assets/pixel.bmp': bmp, 'assets/pixel.png': Buffer.from(imageBytes[0], 'base64'),
    'assets/photo.jpg': Buffer.from(imageBytes[1], 'base64'), 'assets/data.bin': Buffer.from([0, 255, 1, 30]),
  };
  await Promise.all(Object.entries(entries).map(([path, data]) => writeFile(join(dir, path), data)));
  await project.getByLabel('Import project folder').setInputFiles(dir);
  await expect(project.getByRole('heading', { name: 'Thesis' })).toBeVisible();
  const root = project.getByLabel('Root TeX file');
  await root.selectOption('paper/thesis.tex');
  const search = project.getByRole('searchbox', { name: 'Search project' });
  await search.fill('firstmarker');
  await project.getByRole('button', { name: /one.tex:2/ }).click();
  const editor = project.getByRole('textbox', { name: 'LaTeX source' });
  expect(await editor.evaluate(el => el.value.substring(el.selectionStart, el.selectionEnd))).toBe('FirstMarker');
  await search.fill('');
  await editor.fill('EditedFragment');
  await expect(root).toHaveValue('paper/thesis.tex');
  await project.getByRole('button', { name: 'Add file', exact: true }).click();
  await project.getByLabel('File path').fill('notes/draft.txt');
  await project.getByRole('button', { name: 'Create file' }).click();
  await editor.fill('notes content');
  await project.getByRole('button', { name: 'Rename or move' }).click();
  await project.getByLabel('File path').fill('assets/data.bin');
  await project.getByRole('button', { name: 'Apply path' }).click();
  await expect(project.getByRole('alert')).toContainText('already exists');
  await project.getByLabel('File path').fill('appendix/final.txt');
  await project.getByRole('button', { name: 'Apply path' }).click();
  await expect(project.getByRole('button', { name: 'appendix/final.txt' })).toHaveAttribute('aria-current', 'page');
  project.once('dialog', dialog => dialog.accept());
  await project.getByRole('button', { name: 'Delete file' }).click();
  await expect(project.getByRole('button', { name: 'appendix/final.txt' })).toHaveCount(0);
  await project.getByRole('button', { name: 'assets/photo.jpg' }).click();
  await expect(project.getByRole('img', { name: 'assets/photo.jpg' })).toBeVisible();
  await project.getByRole('button', { name: 'paper/parts/one.tex' }).click();
  await expect(project.getByRole('status').first()).toContainText('Saved on this browser');
  await project.reload();
  await expect(editor).toHaveValue('EditedFragment');
  await expect(root).toHaveValue('paper/thesis.tex');
  await project.getByRole('button', { name: 'Preview PDF' }).click();
  const downloadPdf = project.getByRole('link', { name: 'Download PDF' });
  await expect(downloadPdf).toBeVisible({ timeout: 140_000 });
  const downloaded = project.waitForEvent('download');
  await downloadPdf.click();
  const pdf = await downloaded;
  const pdfPath = info.outputPath('thesis.pdf');
  await pdf.saveAs(pdfPath);
  const bytes = await readFile(pdfPath);
  const inspected = inspectPdf(bytes);
  expect(inspected.header).toBe('%PDF-');
  expect(inspected.hasEof).toBe(true);
  expect(inspected.hasPage).toBe(true);
  expect(inspected.text.match(/\/Subtype\s*\/Image\b/g)?.length).toBeGreaterThanOrEqual(3);
  const text = pdfLines(bytes).map(line => line.text).join(' ');
  for (const marker of ['RootMarker', 'EditedFragment', 'SecondMarker']) expect(text).toContain(marker);
  expect(text).not.toContain('Alternate');
  await editor.fill('NewFragment');
  await expect(downloadPdf).toHaveCount(0);
  const zipped = project.waitForEvent('download');
  await project.getByRole('button', { name: 'Export project' }).click();
  const zip = await zipped;
  const archive = info.outputPath('Thesis.zip');
  await zip.saveAs(archive);
  const contents = JSON.parse(execFileSync('python3', ['-c', 'import base64,json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))', archive], { encoding: 'utf8' }));
  for (const [path, data] of Object.entries({ ...entries, 'paper/parts/one.tex': 'NewFragment' })) {
    expect(Buffer.from(contents[path], 'base64')).toEqual(Buffer.from(data));
  }
  expect(Object.keys(contents).sort()).toEqual(Object.keys(entries).sort());
  expect(await readStoredWorkspace(page, baseURL)).toEqual(single);
  await writeFile(info.outputPath('blocked-requests.json'), JSON.stringify(blocked, null, 2));
  expect(blocked.filter(url => !url.startsWith('https://fonts.googleapis.com/css2?'))).toEqual([]);
}
