import { expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { accessibleHtml } from '../../src/lib/accessibleHtml';
import { getImageRecord } from '../../src/lib/idb';

vi.mock('../../src/lib/idb', () => ({ getImageRecord: vi.fn() }));
const parse = async (source, name = 'Notes') =>
  new DOMParser().parseFromString(await accessibleHtml(source, name), 'text/html');

it('model-checks landmark content and navigation for every document of up to three blocks', async () => {
  const blocks = [
    ['\\section{Repeat}', 'h1'],
    ['\\subsection{Repeat}', 'h2'],
    ['\\[x^2\\]', 'math'],
    ['\\begin{verbatim}\nx\n\\end{verbatim}', 'pre'],
  ];
  async function verify(sequence) {
    const doc = await parse(sequence.map(([tex]) => tex).join('\n\n'));
    const main = doc.querySelector('main');
    expect(Array.from(main.children, n => n.localName)).toEqual(sequence.map(([, tag]) => tag));
    const headings = Array.from(main.querySelectorAll('h1,h2'));
    const links = Array.from(doc.querySelectorAll('nav a'));
    expect(links.map(link => doc.getElementById(link.hash.slice(1)))).toEqual(headings);
    expect(new Set(headings.map(h => h.id)).size).toBe(headings.length);
    if (sequence.length < 3) for (const block of blocks) await verify([...sequence, block]);
  }
  await verify([]);
}, 15000);

it('round-trips generated listing text and document titles through a standalone HTML parse', async () => {
  const text = fc.array(fc.constantFrom('\n', ' ', '\t', '<', '>', '"', '&', '\\', '/', '%', 'Ω', '📝', 'a'), { maxLength: 50 }).map(x => x.join(''));
  await fc.assert(fc.asyncProperty(text, text, async (code, title) => {
    const doc = await parse('\\begin{verbatim}\n' + code + '\n\\end{verbatim}', title);
    expect(doc.querySelector('pre > code').textContent).toBe(code);
    expect(doc.querySelector('title').textContent).toBe(title);
    expect(doc.querySelector('textarea,select,script,[contenteditable]')).toBeNull();
  }), { seed: 61412, numRuns: 150 });
});

it('fuzzes incomplete TeX input without losing the main reading landmark', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('\\section{', '\\[', '\\end{', '$', '\\unknown', '%', '}', '\n', '&', 'a', '<', '\\href{'), { maxLength: 18 }), async parts => {
    const doc = await parse(parts.join(''));
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelector('script,iframe,[contenteditable]')).toBeNull();
  }), { seed: 72109, numRuns: 100 });
});

it('emits native math and readable fallback source, and keeps code literal', async () => {
  const doc = await parse('\\[\\sqrt{2}\\]\n\n$\\unknowncommand$\n\n\\texttt{example}');
  expect(doc.querySelector('math msqrt')).toBeTruthy();
  expect(doc.querySelector('math').namespaceURI).toBe('http://www.w3.org/1998/Math/MathML');
  expect(doc.querySelectorAll('code')[0].textContent).toBe('\\unknowncommand');
  expect(doc.querySelectorAll('code')[1].textContent).toBe('example');
});

it('embeds stored images and leaves remote figures as explicit links without fetching them', async () => {
  getImageRecord.mockResolvedValue({ name: 'Chart.png', blob: new Blob(['chart'], { type: 'image/png' }) });
  const doc = await parse('\\includegraphics{texure-image:123}\n\n\\includegraphics{https://example.org/chart.png}\n\n\\includegraphics{figs/missing.png}');
  expect(doc.images).toHaveLength(1);
  expect(doc.images[0].src).toMatch(/^data:image\/png;base64,/);
  expect(doc.images[0].alt).toBe('Chart.png');
  expect(doc.querySelector('main a').getAttribute('href')).toBe('https://example.org/chart.png');
  expect(doc.querySelector('main').textContent).toContain('figs/missing.png');
  getImageRecord.mockResolvedValue(undefined);
  await expect(parse('\\includegraphics{texure-image:missing}')).rejects.toThrow(/missing/);
});

it('preserves the note reference graph for each arrangement of automatic and explicitly reused numbers', async () => {
  for (let size = 0; size <= 3; size++) {
    for (let bits = 0; bits < 2 ** size; bits++) {
      const labels = [];
      let automatic = 0;
      const source = Array.from({ length: size }, (_, index) => {
        const explicit = Boolean(bits & (1 << index));
        labels.push(String(explicit ? 1 : ++automatic));
        return `word\\footnote${explicit ? '[1]' : ''}{note ${index}}`;
      });
      const doc = await parse(source.join(' '));
      const refs = Array.from(doc.querySelectorAll('a[role="doc-noteref"]'));
      expect(refs.map(link => link.textContent)).toEqual(labels);
      expect(new Set(refs.map(link => link.hash)).size).toBe(size);
      refs.forEach((ref, i) => {
        const item = doc.getElementById(ref.hash.slice(1));
        expect(item.value).toBe(Number(labels[i]));
        expect(item.textContent).toContain('note ' + i);
        expect(doc.getElementById(item.querySelector('a[role="doc-backlink"]').hash.slice(1))).toBe(ref);
      });
    }
  }
});
