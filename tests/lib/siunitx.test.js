import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { siunitxPreviewMode, siunitxCommandTex, siunitxMathTex } from '../../src/lib/siunitx';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';
import { accessibleHtml } from '../../src/lib/accessibleHtml';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';

const r = String.raw;
const documentTex = body => r`\documentclass{article}
\usepackage{amsmath,siunitx}
\begin{document}
${body}
\end{document}`;
const visual = source => {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  return root;
};

describe('siunitx', () => {
  it('recognizes an active package declaration and keeps custom names and settings opaque', () => {
    expect(siunitxPreviewMode(r`\RequirePackage  {amsmath, siunitx}`)).toBe('default');
    for (const preamble of [
      r`% \usepackage{siunitx}`, r`\newcommand{\example}{\usepackage{siunitx}}`,
      r`\usepackage{notsiunitx}`,
    ]) expect(siunitxPreviewMode(preamble)).toBeNull();
    for (const preamble of [r`\usepackage[locale=DE]{siunitx}`, r`\usepackage{siunitx}\sisetup{per-mode=symbol}`]) {
      expect(siunitxPreviewMode(preamble)).toBe('source');
      const root = visual(preamble + r`\begin{document}$v=\qty{5}{\metre}$\end{document}`);
      expect(root.querySelector('textarea').value).toBe(r`$v=\qty{5}{\metre}$`);
    }
    expect(siunitxPreviewMode(r`\usepackage{siunitx}`, r`\sisetup{locale=FR}`)).toBe('source');
    expect(siunitxPreviewMode(r`\usepackage{siunitx}`, r`% \sisetup{locale=FR}`)).toBe('default');
    expect(visual(r`\unit{\meter}`).querySelector('textarea').value).toBe(r`\unit{\meter}`);
  });

  it('formats signs, grouping, decimal markers, powers, prefixes, abbreviations and literal unit symbols', () => {
    for (const [command, tex] of [
      [r`\num{42}`, '42'], [r`\SI{5}{\meter}`, r`5\,\mathrm{m}`],
      [r`\num{-.00340e-005}`, r`-0.003\,40\times 10^{-5}`],
      [r`\num{+0012345,67890D+3}`, r`12\,345.678\,90\times 10^{3}`],
      [r`\num{-00,0000e-0}`, '0.0000'], [r`\num{0001.}`, '1'],
      [r`\qty{8.20}{\kilo\metre\per\second\squared}`, r`8.20\,\mathrm{km}\,\mathrm{s}^{-2}`],
      [r`\unit{\square\micro\metre}`, r`\mathrm{\text{µ}m}^{2}`], [r`\si{\cubic\metre}`, r`\mathrm{m}^{3}`],
      [r`\unit{\per\second\tothe{-4}}`, r`\mathrm{s}^{4}`], [r`\unit{\byte\per\ms}`, r`\mathrm{B}\,\mathrm{ms}^{-1}`],
      [r`\si{km/s}`, r`\mathrm{km/s}`], [r`\unit{kg.m}`, r`\mathrm{kg\,m}`],
      [r`\unit{\kohm}`, r`\mathrm{k\Omega}`],
    ]) expect(siunitxCommandTex(command)).toBe(tex);
  });

  it('model-checks every command, sign, prefix, unit, reciprocal and power in a bounded grammar', () => {
    let checked = 0;
    for (const command of ['SI', 'qty', 'si', 'unit']) {
      const quantity = command === 'SI' || command === 'qty';
      for (const number of quantity ? ['0', '5', '-12.4'] : ['']) {
        for (const [prefix, symbol] of [['', ''], ['\\kilo', 'k'], ['\\milli', 'm']]) {
          for (const [unit, name] of [['\\metre', 'm'], ['\\second', 's'], ['\\gram', 'g']]) {
            for (const reciprocal of ['', '\\per']) {
              for (const [suffix, exponent] of [['', 1], ['\\squared', 2], ['\\cubed', 3]]) {
                const power = reciprocal ? -exponent : exponent;
                const call = '\\' + command + (quantity ? '{' + number + '}' : '') + '{' + reciprocal + prefix + unit + suffix + '}';
                const expected = (quantity ? number + '\\,' : '') + '\\mathrm{' + symbol + name + '}' + (power === 1 ? '' : '^{' + power + '}');
                expect(siunitxCommandTex(call)).toBe(expected);
                expect(siunitxMathTex('A=' + call + '+x')).toBe('A={' + expected + '}+x');
                checked++;
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(432);
  });

  it('preserves unsupported commands, options, delimited math and multiline source through visual edits', () => {
    const calls = [
      r`\qty[per-mode=symbol]{1}{\metre\per\second}`, r`\numlist{1;2;3}`,
      r`\SI{5}{\custom}`, r`\qty{5}`, r`\si{\milli}`, r`\unit{\second\tothe{x}}`,
      r`$\qty{5}{\custom} + 1$`, r`\(\num[locale=DE]{12.5}\)`,
    ];
    const valid = '\\SI \r\n {5}\t{\\meter}';
    const equations = [r`$\num{4}$`, r`\(\unit{\second}\)`, '$$\r\n\\num{12}\r\n$$', r`\[\qty{6}{\m}\]`];
    const body = [valid, ...equations, ...calls, 'Neighbor'].join('\n\n');
    const root = visual(documentTex(body));
    expect([...root.querySelectorAll('textarea')].map(el => el.value)).toEqual(calls);
    expect(root.querySelectorAll('.katex')).toHaveLength(5);
    root.lastElementChild.textContent = 'Changed';
    const result = htmlToLatex(root);
    for (const original of [valid, ...equations, ...calls]) expect(result).toContain(original);
    expect(normalizeLatexForPdf(documentTex(body))).toBe(documentTex(body));
    expect(result).toContain('Changed');
  });

  it('keeps comments, literal code and escaped command names outside the preview', () => {
    const call = r`\SI{5}{\meter}`;
    const body = r`\begin{verbatim}
${call}
\end{verbatim}

\verb|${call}| % ${call}

${call}`;
    const root = visual(documentTex(body));
    expect(root.querySelectorAll('.katex')).toHaveLength(1);
    expect(root.querySelector('.texure-code-input').value).toBe(call);
    expect(siunitxMathTex(r`\\num{1} + \verb|\num{3}|
% \num{4}
\num{5}`)).toBe(r`\\num{1} + \verb|\num{3}|
% \num{4}
{5}`);
    for (const v of ['\\num{.}', '\\num{5}{6}', '\\notnum{1}', '\\unit{}', '\\si{\\}', '\\unit{\\per}', '\\unit{\\meter\\tothe}', '\\unit{\\square\\metre\\squared}']) {
      expect(siunitxCommandTex(v)).toBeNull();
    }
  });

  it('keeps MathML and the original LaTeX annotation in accessible HTML', async () => {
    const call = r`\qty{2.5}{\metre\per\second\squared}`;
    const root = new DOMParser().parseFromString(await accessibleHtml(documentTex(call + ' and $a=' + call + '$'), 'Units'), 'text/html');
    expect(root.querySelectorAll('math')).toHaveLength(2);
    expect(root.querySelector('msup')).toBeTruthy();
    expect([...root.querySelectorAll('annotation')].map(el => el.textContent)).toEqual([call, 'a=' + call]);
  });

  it('checks generated whitespace and source spelling across visual and PDF round trips', () => {
    fc.assert(fc.property(fc.integer({ min: -9999, max: 9999 }), fc.constantFrom('SI', 'qty'),
      fc.constantFrom('', ' ', '\t', '\r\n'), fc.constantFrom('\\kg', '\\milli\\volt', '\\metre\\per\\second'),
      (value, cmd, gap, unit) => {
        const qty = '\\' + cmd + gap + '{' + value + '.00}' + gap + '{' + unit + '}';
        const body = 'Before ' + qty + ' and $f(' + qty + ')$ after.';
        const tex = documentTex(body);
        const root = visual(tex);
        expect(root.querySelectorAll('math')).toHaveLength(2);
        expect(htmlToLatex(root)).toBe(body);
        expect(normalizeLatexForPdf(tex)).toBe(tex);
      }), { seed: 20261210, numRuns: 120 });
  });

  it('fuzzes unsupported unit expressions and keeps their source in an editable field', () => {
    const tokens = fc.constantFrom(' ', '\\metre', '\\per', '\\mole', '\\kilo', '\\tothe{2}', '\\squared', 'x', '/');
    fc.assert(fc.property(fc.array(tokens, { maxLength: 25 }), parts => {
      const call = '\\unit{' + parts.join('') + '\\UndefinedUnit}';
      expect(siunitxCommandTex(call)).toBeNull();
      expect(siunitxMathTex('v=' + call)).toBeNull();
      const root = visual(documentTex(call));
      expect(root.querySelector('textarea').value).toBe(call);
      expect(htmlToLatex(root)).toBe(call);
    }), { seed: 53010, numRuns: 150 });
  });
});
