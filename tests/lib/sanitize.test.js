import { describe, it, expect } from 'vitest';
import { sanitizeEditorHtml, maybeSanitizeEditorHtml } from '../../src/lib/sanitize';

describe('sanitizeEditorHtml', () => {
  it('returns empty string for empty input', () => {
    expect(sanitizeEditorHtml('')).toBe('');
    expect(sanitizeEditorHtml(null)).toBe('');
  });

  it('removes scripts and event handlers', () => {
    const dirty = `<p>Hello</p><script>alert(1)</script><img src="/x" onerror="alert(1)" />`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toContain('<p>Hello</p>');
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/onerror\s*=/i);
  });

  it('strips javascript: hrefs and forces safe rel for _blank', () => {
    const dirty = `<a href="javascript:alert(1)" target="_blank">x</a><a href="https://example.com" target="_blank">ok</a>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toMatch(/href="https:\/\/example\.com"/);
    expect(clean).toMatch(/rel="noopener noreferrer"/);
  });

  it('unwraps unknown tags but removes dangerous ones', () => {
    const dirty = `<foo><b>ok</b></foo><iframe src="https://example.com"></iframe><style>body{}</style>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toContain('<b>ok</b>');
    expect(clean).not.toMatch(/<foo/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/<style/i);
  });

  it('sanitizes styles and attributes', () => {
    const dirty = `<p id="x" style="color: #abc; position: fixed; background-image:url(javascript:1); font-size: 13px; background-color: <bad>;" contenteditable="true">t</p>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).not.toMatch(/id="x"/);
    expect(clean).toMatch(/contenteditable="false"/);
    expect(clean).toMatch(/color:\s*#abc/i);
    expect(clean).toMatch(/font-size:\s*13px/i);
    expect(clean).not.toMatch(/position:/i);
    expect(clean).not.toMatch(/url\s*\(/i);
    expect(clean).not.toMatch(/<bad>/i);
  });

  it('removes style attribute when nothing is allowed', () => {
    const dirty = `<p style="position: fixed;">x</p>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toContain('<p>x</p>');
    expect(clean).not.toMatch(/style=/i);
  });

  it('removes empty styles and strips suspicious values from allowed properties', () => {
    const dirty = `<p style="">a</p><span style="max-width:url(javascript:1); color: expression(alert(1));">b</span>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toContain('<p>a</p>');
    expect(clean).not.toMatch(/style=""/i);
    expect(clean).not.toMatch(/url\s*\(/i);
    expect(clean).not.toMatch(/expression\s*\(/i);
  });

  it('drops unsafe length values for dimension styles', () => {
    const dirty = `<p style="width: 1vh; height: 10px; margin-left: calc(1px);">x</p>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).not.toMatch(/width:\s*1vh/i);
    expect(clean).not.toMatch(/margin-left:\s*calc/i);
    expect(clean).toMatch(/height:\s*10px/i);
  });

  it('preserves explicit contenteditable="false"', () => {
    const dirty = `<p contenteditable="false">x</p>`;
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toMatch(/contenteditable="false"/);
  });

  it('filters link and image URLs and normalizes target/rel', () => {
    const dirty = [
      `<a href="data:text/html;base64,AAAA" target="_self" rel="x">bad</a>`,
      `<a href="/ok" target="_blank" rel="x">ok</a>`,
      `<img src="data:text/html;base64,AAAA" alt="x" />`,
      `<img src="data:image/png;base64,iVBORw0KGgo=" alt="ok" />`,
    ].join('');
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).not.toMatch(/data:text\/html/i);
    expect(clean).toMatch(/href="\/ok"/);
    expect(clean).toMatch(/target="_blank"/);
    expect(clean).toMatch(/rel="noopener noreferrer"/);
    expect(clean).toMatch(/data:image\/png/i);
  });

  it('preserves KaTeX layout-critical inline styles', () => {
    const dirty = [
      `<span class="katex">`,
      `  <span class="strut" style="height:0.9475em;vertical-align:-0.2831em;"></span>`,
      `  <span style="top:-2.4169em;margin-left:0em;margin-right:0.05em; background-image:url(javascript:1);"></span>`,
      `  <span class="frac-line" style="border-bottom-width:0.04em;border-style:solid;border-width:0.04em;"></span>`,
      `</span>`,
    ].join('');
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toMatch(/height:\s*0\.9475em/i);
    expect(clean).toMatch(/vertical-align:\s*-0\.2831em/i);
    expect(clean).toMatch(/top:\s*-2\.4169em/i);
    expect(clean).toMatch(/margin-left:\s*0em/i);
    expect(clean).toMatch(/margin-right:\s*0\.05em/i);
    expect(clean).toMatch(/border-bottom-width:\s*0\.04em/i);
    expect(clean).toMatch(/border-style:\s*solid/i);
    expect(clean).toMatch(/border-width:\s*0\.04em/i);
    expect(clean).not.toMatch(/background-image/i);
    expect(clean).not.toMatch(/url\s*\(/i);
  });

  it('drops unsafe KaTeX length values and non-solid borders', () => {
    const dirty = [
      `<span class="katex">`,
      `  <span style="height:calc(1px);border-style:dotted;border-width:0.1em;"></span>`,
      `</span>`,
    ].join('');
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).not.toMatch(/height:\s*calc/i);
    expect(clean).not.toMatch(/border-style:\s*dotted/i);
    expect(clean).toMatch(/border-width:\s*0\.1em/i);
  });

  it('preserves code block UI controls and texure data attrs', () => {
    const dirty = [
      `<div class="texure-codeblock" data-texure-code="a%0Ab" data-texure-code-lang="python" onclick="alert(1)" contenteditable="false">`,
      `  <select onchange="alert(2)"><option value="python" selected data-bad="1">python</option></select>`,
      `  <textarea>print(1)</textarea>`,
      `</div>`,
    ].join('');
    const clean = sanitizeEditorHtml(dirty);
    expect(clean).toContain('class="texure-codeblock"');
    expect(clean).toContain('data-texure-code="a%0Ab"');
    expect(clean).toContain('data-texure-code-lang="python"');
    expect(clean).toContain('<select');
    expect(clean).toMatch(/<option[^>]*value="python"[^>]*selected/i);
    expect(clean).toContain('<textarea');
    expect(clean).not.toMatch(/onclick|onchange/i);
    expect(clean).not.toMatch(/data-bad/i);
  });
});

describe('maybeSanitizeEditorHtml', () => {
  it('leaves an editor-owned math widget intact while typing next to it', () => {
    const html = '<span class="math-inline" contenteditable="false" style="width: 12px;">x</span>';
    expect(maybeSanitizeEditorHtml(html)).toBe(html);
  });

  it('returns empty string for empty input', () => {
    expect(maybeSanitizeEditorHtml('')).toBe('');
  });

  it('returns input when not suspicious', () => {
    const html = '<p>safe</p>';
    expect(maybeSanitizeEditorHtml(html)).toBe(html);
  });

  it('retains internal temporary markers while removing unsafe attributes', () => {
    const out = sanitizeEditorHtml('<span data-texure-temp-id="math-temp-1" contenteditable="false" onclick="alert(1)">equation</span>');
    expect(out).toContain('data-texure-temp-id="math-temp-1"');
    expect(out).not.toContain('onclick');
  });

  it('sanitizes when suspicious patterns exist', () => {
    const html = '<p onclick="alert(1)">x</p>';
    const out = maybeSanitizeEditorHtml(html);
    expect(out).not.toMatch(/onclick/i);
  });
});

describe('font-weight and font-style allowlist', () => {
  const styleOf = (html) => {
    const t = document.createElement('template');
    t.innerHTML = sanitizeEditorHtml(html);
    return t.content.firstElementChild.getAttribute('style');
  };

  it.each(['normal', 'bold', 'bolder', 'lighter', '100', '400', '700', '900', ' BOLD '])('keeps font-weight %j', (value) => {
    expect(styleOf(`<span style="font-weight: ${value}">x</span>`)).toBe(`font-weight: ${value.trim().toLowerCase()}`);
  });

  it.each(['normal', 'italic', 'oblique', 'Italic'])('keeps font-style %j', (value) => {
    expect(styleOf(`<span style="font-style: ${value}">x</span>`)).toBe(`font-style: ${value.toLowerCase()}`);
  });

  it('keeps both next to other allowed styles', () => {
    expect(styleOf('<span style="color: red; font-weight: normal; font-style: italic">x</span>'))
      .toBe('color: red; font-weight: normal; font-style: italic');
  });

  it.each([
    ['font-weight', 'expression(alert(1))'],
    ['font-weight', 'url(javascript:alert(1))'],
    ['font-weight', '\\65 xpression(alert(1))'],
    ['font-weight', 'bo\\6c d'],
    ['font-weight', 'bold/**/'],
    ['font-weight', '/**/bold'],
    ['font-weight', 'bold !important'],
    ['font-weight', 'bold\nitalic'],
    ['font-weight', '0'],
    ['font-weight', '50'],
    ['font-weight', '450'],
    ['font-weight', '1000'],
    ['font-weight', '9000000'],
    ['font-weight', '-700'],
    ['font-weight', '700.0'],
    ['font-weight', 'inherit'],
    ['font-weight', 'var(--w)'],
    ['font-weight', 'calc(700)'],
    ['font-style', 'oblique 10deg'],
    ['font-style', 'italic !important'],
    ['font-style', 'expression(alert(1))'],
    ['font-style', 'ital\\69 c'],
    ['font-style', 'inherit'],
  ])('drops %s %j', (prop, value) => {
    const t = document.createElement('template');
    t.innerHTML = '<span>x</span>';
    t.content.firstElementChild.setAttribute('style', `color: red; ${prop}: ${value}`);
    expect(styleOf(t.innerHTML)).toBe('color: red');
  });

  it('cannot smuggle another declaration or break out of the attribute', () => {
    const t = document.createElement('template');
    t.innerHTML = '<span>x</span>';
    t.content.firstElementChild.setAttribute('style', 'font-weight: bold" onmouseover="alert(1); font-style: italic\n; position: fixed');
    const out = sanitizeEditorHtml(t.innerHTML);
    expect(out).not.toMatch(/onmouseover|position|font-weight/);
    expect(styleOf(t.innerHTML)).toBe('font-style: italic');
  });

  it('applies the same allowlist inside KaTeX output', () => {
    const out = sanitizeEditorHtml('<span class="katex"><span style="font-style: italic; font-weight: expression(1)">x</span></span>');
    expect(out).toContain('style="font-style: italic"');
    expect(out).not.toMatch(/expression/);
  });
});
