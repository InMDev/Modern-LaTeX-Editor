import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import RibbonToolbar from '../../src/features/Toolbar/RibbonToolbar';
import { LayoutTab } from '../../src/features/layout/LayoutTab';
import { PageSetupDialog } from '../../src/features/layout/PageSetupDialog';
import { ParagraphDialog } from '../../src/features/layout/ParagraphDialog';
import { PageRuler, VerticalRuler } from '../../src/features/layout/PageRuler';

const letter = {
  paper: 'letterpaper', landscape: false, width: 8.5, height: 11, left: 1, right: 1, top: 1, bottom: 1,
  spacing: 1, columns: 1, classMargins: { left: 1.86, right: 1.86, top: 1.49, bottom: 1.61 },
};
const plain = { left: 0, right: 0, firstLine: 0, before: 0, after: 0 };
const button = name => screen.getByRole('button', { name });
const item = name => screen.getByRole(/^\^?(Custom|More|Paragraph options)/.test(name.source ?? name) ? 'menuitem' : 'menuitemradio', { name });
const field = name => screen.getByRole('spinbutton', { name });
const slider = name => screen.getByRole('slider', { name });
const type = (input, value) => fireEvent.change(input, { target: { value } });
const byMouse = name => fireEvent.click(button(name), { detail: 1 });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function setup(props = {}) {
  const calls = Object.fromEntries(['onPage', 'onParagraph', 'onColumns', 'onBreak', 'onPageSetup', 'onParagraphSettings', 'onHistory'].map(name => [name, vi.fn()]));
  function Host() {
    const [page, setPage] = useState(props.page === undefined ? letter : props.page);
    const [paragraph, setParagraph] = useState(props.paragraph === undefined ? plain : props.paragraph);
    calls.setPage = setPage;
    calls.setParagraph = setParagraph;
    return <>
      <div data-testid="page" tabIndex={0} />
      <LayoutTab page={page} paragraph={paragraph} columns={props.columns ?? 1} {...calls}
        onPage={(patch, ...rest) => { calls.onPage(patch, ...rest); setPage(old => ({ ...old, ...patch })); }}
        onParagraph={(patch, ...rest) => { calls.onParagraph(patch, ...rest); setParagraph(old => ({ ...old, ...patch })); }} />
    </>;
  }
  render(<Host />);
  return calls;
}

describe('dropdowns', () => {
  it('opened by mouse, leave focus on the page and close on an outside press', () => {
    setup();
    const page = screen.getByTestId('page');
    page.focus();
    expect(fireEvent.mouseDown(button('Margins'))).toBe(false);
    byMouse('Margins');
    expect(screen.getByRole('menu', { name: 'Margins' })).toBeTruthy();
    expect(document.activeElement).toBe(page);
    expect(fireEvent.mouseDown(item(/^Normal/))).toBe(false);
    fireEvent.pointerDown(page);
    expect(screen.queryByRole('menu')).toBeNull();
    byMouse('Margins');
    fireEvent.keyDown(page, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(page);
  });

  it('opened by mouse, still take the arrow keys and give focus back to the page', () => {
    const { onPage } = setup();
    const page = screen.getByTestId('page');
    page.focus();
    byMouse('Margins');
    fireEvent.keyDown(page, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item(/^Normal/));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.click(document.activeElement);
    expect(onPage).toHaveBeenCalledExactlyOnceWith({ left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 });
    expect(document.activeElement).toBe(page);
  });

  it('work by keyboard: open on the current choice, wrap, Home, End, Escape and Tab', () => {
    setup({ columns: 2 });
    const trigger = button('Columns');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Two'));
    for (const [key, name] of [['ArrowDown', 'Three'], ['ArrowDown', 'One'], ['ArrowUp', 'Three'], ['Home', 'One'], ['End', 'Three']]) {
      fireEvent.keyDown(document.activeElement, { key });
      expect(document.activeElement).toBe(item(name));
    }
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('Three'));
    // Tab moves on from the button, so the browser default must run.
    expect(fireEvent.keyDown(document.activeElement, { key: 'Tab' })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger); // Enter and Space click with no pointer detail.
    expect(document.activeElement).toBe(item('Two'));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('close when typing continues on the page', () => {
    setup();
    byMouse('Breaks');
    fireEvent.keyDown(screen.getByTestId('page'), { key: 'Shift' });
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('page'), { key: 'a' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('stay inside a small window', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 950, bottom: 100, width: 60 });
    setup();
    byMouse('Size');
    const { style } = screen.getByRole('menu');
    expect(parseFloat(style.left) + 300).toBeLessThanOrEqual(window.innerWidth);
    expect(parseFloat(style.top) + parseFloat(style.maxHeight)).toBeLessThanOrEqual(window.innerHeight);
    vi.stubGlobal('innerHeight', 200);
    fireEvent(window, new Event('resize'));
    expect(parseFloat(style.top)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(style.maxHeight)).toBeGreaterThan(150);
    vi.unstubAllGlobals();
  });
});

describe('page setup group', () => {
  it('marks the margins in force and applies presets, the class margins and the last custom ones', () => {
    localStorage.setItem('texure.layout.customMargins', '{"left":1.25,"right":1.5,"top":0.8,"bottom":0.9}');
    const { onPage, onPageSetup } = setup();
    byMouse('Margins');
    expect(item(/^Normal/).getAttribute('aria-checked')).toBe('true');
    expect(item(/^Moderate/).textContent).toMatch(/Top: 1″\s*Bottom: 1″\s*Left: 0\.75″\s*Right: 0\.75″/);
    fireEvent.click(item(/^LaTeX default/));
    byMouse('Margins');
    expect(screen.getAllByRole('menuitemradio', { checked: true })).toEqual([item(/^LaTeX default/)]);
    fireEvent.click(item(/^Last custom setting/));
    expect(onPage.mock.calls).toEqual([[letter.classMargins], [{ left: 1.25, right: 1.5, top: 0.8, bottom: 0.9 }]]);
    byMouse('Margins');
    fireEvent.click(item(/^Custom margins/));
    expect(onPageSetup).toHaveBeenCalledTimes(1);
  });

  it('shows margins that match no preset at the custom command, and ignores damaged saved ones', () => {
    localStorage.setItem('texure.layout.customMargins', '{"left":"wide"}');
    setup({ page: { ...letter, left: 1.3 } });
    byMouse('Margins');
    expect(screen.queryByRole('menuitemradio', { checked: true })).toBeNull();
    expect(item(/^Custom margins/).getAttribute('aria-current')).toBe('true');
    expect(item(/^Custom margins/).textContent).toContain('Left: 1.3″');
    expect(screen.queryByText('Last custom setting')).toBeNull();
  });

  it('does not apply margins that leave no room for text', () => {
    const { onPage } = setup({ page: { ...letter, paper: 'custom', width: 4.5, height: 6 } });
    byMouse('Margins');
    expect(item(/^Wide/).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(item(/^Wide/));
    expect(onPage).not.toHaveBeenCalled();
  });

  it('turns the paper once, and leaves its margins to the page model', () => {
    const { onPage } = setup();
    byMouse('Orientation');
    fireEvent.click(item('Portrait'));
    expect(onPage).not.toHaveBeenCalled();
    byMouse('Orientation');
    fireEvent.click(item('Landscape'));
    expect(onPage).toHaveBeenCalledExactlyOnceWith({ landscape: true });
  });

  it('lists papers as they will print, and sends paper, columns and breaks', () => {
    const calls = setup({ page: { ...letter, landscape: true, width: 11, height: 8.5 }, columns: 3 });
    byMouse('Size');
    expect(item(/^Letter/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item(/^A4 11\.69 × 8\.27 in/));
    expect(calls.onPage).toHaveBeenCalledExactlyOnceWith({ paper: 'a4paper' });
    byMouse('Size');
    fireEvent.click(item(/^More paper sizes/));
    expect(calls.onPageSetup).toHaveBeenCalledTimes(1);
    byMouse('Columns');
    expect(item('Three').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item('Two'));
    expect(calls.onColumns).toHaveBeenCalledExactlyOnceWith(2);
    for (const [name, key] of [[/^Page break/, 'page'], [/^Column break/, 'column'], [/^Clear page.*figures.*\\clearpage/, 'clear']]) {
      byMouse('Breaks');
      fireEvent.click(screen.getByRole('menuitem', { name }));
      expect(calls.onBreak).toHaveBeenLastCalledWith(key);
    }
  });

  it('offers a column break only inside columns, where LaTeX accepts it', () => {
    const { onBreak } = setup({ columns: 1 });
    byMouse('Breaks');
    const column = screen.getByRole('menuitem', { name: /^Column break/ });
    expect(column.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(column);
    expect(onBreak).not.toHaveBeenCalled();
  });

  it('explains a custom LaTeX layout and keeps the controls that do not need it', () => {
    const { onParagraph, onBreak } = setup({ page: null });
    for (const name of ['Margins', 'Orientation', 'Size', 'Line spacing']) expect(button(name).disabled).toBe(true);
    expect(screen.getByText('This document sets its layout with custom LaTeX. Edit it in Source.')).toBeTruthy();
    type(field('Indent left (in)'), '0.5');
    expect(onParagraph.mock.calls[0][0]).toEqual({ left: 0.5 });
    byMouse('Breaks');
    fireEvent.click(screen.getByRole('menuitem', { name: /^Page break/ }));
    expect(onBreak).toHaveBeenCalledExactlyOnceWith('page');
  });
});

describe('paragraph group', () => {
  it('applies valid numbers while typing, as one gesture for each visit to the field', () => {
    const { onParagraph } = setup();
    const left = field('Indent left (in)');
    act(() => left.focus());
    for (const text of ['0', '0.', '0.7', '0.75', '0.75x']) type(left, text);
    expect(left.value).toBe('0.75x');
    expect(left.getAttribute('aria-invalid')).toBe('true');
    fireEvent.keyDown(left, { key: 'ArrowUp' });
    expect(left.value).toBe('0.8');
    type(left, '');
    act(() => left.blur());
    expect(onParagraph.mock.calls.map(([patch]) => patch)).toEqual([{ left: 0.7 }, { left: 0.75 }, { left: 0.8 }, { left: null }]);
    const [first, ...rest] = onParagraph.mock.calls.map(([, gesture]) => gesture);
    expect(first).toBeTypeOf('object');
    expect(rest.every(gesture => gesture === first)).toBe(true);
    expect(left.value).toBe('');
    expect(left.placeholder).toBe('Auto');
    act(() => left.focus());
    type(left, '1');
    expect(onParagraph.mock.lastCall[1]).toBeTypeOf('object');
    expect(onParagraph.mock.lastCall[1]).not.toBe(first);
  });

  it('restores the value in force after invalid text, and follows changes from outside', () => {
    const { onParagraph, setParagraph } = setup({ paragraph: { ...plain, before: 6 } });
    const before = field('Spacing before (pt)');
    act(() => before.focus());
    for (const text of ['-3', 'abc', '9999']) type(before, text);
    expect(before.value).toBe('9999');
    act(() => before.blur());
    expect(before.value).toBe('6');
    expect(onParagraph).not.toHaveBeenCalled();
    act(() => before.focus());
    type(before, '8');
    act(() => setParagraph({ ...plain, before: 3 }));
    expect(before.value).toBe('3');
  });

  it('explains a number out of range, and leaving the field brings back the value from before', () => {
    const { onParagraph } = setup({ paragraph: { ...plain, left: 0.5 } });
    const left = field('Indent left (in)');
    act(() => left.focus());
    type(left, '1');
    expect(screen.queryByRole('alert')).toBeNull();
    type(left, '12');
    expect(screen.getByRole('alert').textContent).toMatch(/^Enter 0 to [\d.]+ in$/);
    act(() => left.blur());
    expect(onParagraph.mock.calls.map(([patch]) => patch)).toEqual([{ left: 1 }, { left: 0.5 }]);
    expect(onParagraph.mock.calls[0][1]).toBe(onParagraph.mock.calls[1][1]);
    expect(left.value).toBe('0.5');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('accepts other units and converts them', () => {
    const { onParagraph } = setup();
    for (const [name, text] of [['Indent left (in)', '2.54 cm'], ['Indent right (in)', '12,7mm'], ['Spacing before (pt)', '1in']]) type(field(name), text);
    expect(onParagraph.mock.calls.map(([patch]) => patch)).toEqual([{ left: 1 }, { right: 0.5 }, { before: 72.27 }]);
  });

  it('sends undo and redo in a field to the page', () => {
    const { onHistory } = setup();
    const left = field('Indent left (in)');
    expect(fireEvent.keyDown(left, { key: 'z', ctrlKey: true })).toBe(false);
    fireEvent.keyDown(left, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(onHistory.mock.calls).toEqual([['undo'], ['redo']]);
  });

  it('steps by 0.1 in and 6 pt with the arrow keys and the buttons, from Auto as from zero', () => {
    const { onParagraph } = setup({ paragraph: { left: 0.25, right: null, firstLine: null, before: null, after: 6 } });
    const step = (name, key) => fireEvent.keyDown(field(name), { key });
    step('Indent left (in)', 'ArrowUp');
    step('Indent right (in)', 'ArrowDown');
    step('Spacing before (pt)', 'ArrowUp');
    expect(fireEvent.mouseDown(button('Decrease spacing after (pt)'))).toBe(false);
    fireEvent.click(button('Decrease spacing after (pt)'));
    expect(onParagraph.mock.calls.map(([patch]) => patch)).toEqual([{ left: 0.3 }, { right: 0 }, { before: 6 }, { after: 0 }]);
  });

  it('offers first line choices and keeps a hanging line inside the margin', () => {
    const { onParagraph, onParagraphSettings } = setup();
    const choose = name => { byMouse('First line'); fireEvent.click(item(name)); };
    choose(/^First line/);
    choose(/^Hanging/);
    byMouse('First line');
    expect(item(/^Hanging/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item(/^None/));
    choose(/^Hanging/);
    expect(onParagraph.mock.calls.map(([patch]) => patch)).toEqual([
      { firstLine: 0.5 }, { firstLine: -0.5, left: 0.5 }, { firstLine: 0 }, { firstLine: -0.5 }]);
    type(field('Indent left (in)'), '0.2');
    expect(onParagraph).toHaveBeenCalledTimes(4);
    choose(/^Paragraph options/);
    expect(onParagraphSettings).toHaveBeenCalledTimes(1);
  });

  it('sets line spacing for the document from the list or as a number', () => {
    const { onPage } = setup();
    byMouse('Line spacing');
    expect(item('1.0').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item('1.15'));
    byMouse('Line spacing');
    fireEvent.click(item(/^Custom/));
    const spacing = within(screen.getByRole('dialog', { name: 'Line spacing' })).getByRole('spinbutton');
    type(spacing, '4');
    expect(button('OK').disabled).toBe(true);
    type(spacing, '1.7');
    fireEvent.click(button('OK'));
    expect(onPage.mock.calls).toEqual([[{ spacing: 1.15 }], [{ spacing: 1.7 }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    byMouse('Line spacing');
    expect(item(/^Custom… 1\.7/).getAttribute('aria-current')).toBe('true');
  });

  it('is disabled without a paragraph', () => {
    setup({ paragraph: null });
    for (const name of ['Indent left (in)', 'Indent right (in)', 'Spacing before (pt)', 'Spacing after (pt)']) {
      expect(field(name).disabled).toBe(true);
      expect(field(name).value).toBe('');
    }
    expect(button('First line').disabled).toBe(true);
    expect(button('Margins').disabled).toBe(false);
  });
});

describe('Page Setup dialog', () => {
  const open = (page = letter) => {
    const calls = { onPage: vi.fn(), onClose: vi.fn() };
    return { ...render(<PageSetupDialog page={page} {...calls} />), ...calls };
  };
  const radio = name => screen.getByRole('radio', { name });

  it('sends one patch with only the changed values and remembers custom margins', () => {
    const { onPage, onClose } = open({ ...letter, right: 1.23456 });
    expect(screen.getByRole('dialog', { name: 'Page Setup' }).getAttribute('aria-modal')).toBe('true');
    expect(field('Right margin (in)').value).toBe('1.23');
    type(field('Left margin (in)'), '1.5');
    fireEvent.keyDown(field('Bottom margin (in)'), { key: 'ArrowUp' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Paper size' }), { target: { value: 'a4paper' } });
    expect(onPage).not.toHaveBeenCalled();
    fireEvent.click(button('OK'));
    expect(onPage).toHaveBeenCalledExactlyOnceWith({ left: 1.5, bottom: 1.1, paper: 'a4paper' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('texure.layout.customMargins'))).toEqual({ left: 1.5, right: 1.23456, top: 1, bottom: 1.1 });
  });

  it('sends nothing when nothing changed or the dialog is cancelled', () => {
    const { onPage, onClose } = open();
    fireEvent.click(button('OK'));
    type(field('Left margin (in)'), '2');
    fireEvent.click(button('Cancel'));
    fireEvent.keyDown(field('Left margin (in)'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onPage).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('rotates margins with the paper, and back again', () => {
    const { onPage } = open({ ...letter, left: 1.1, right: 1.2, top: 1.3, bottom: 1.4 });
    const shown = () => Object.fromEntries(['Left', 'Right', 'Top', 'Bottom'].map(side => [side, field(side + ' margin (in)').value]));
    const before = shown();
    fireEvent.click(radio('Landscape'));
    expect(shown()).toEqual({ Top: '1.1', Bottom: '1.2', Left: '1.4', Right: '1.3' });
    expect([field('Width (in)').value, field('Height (in)').value]).toEqual(['11', '8.5']);
    fireEvent.click(radio('Portrait'));
    expect(shown()).toEqual(before);
    fireEvent.click(radio('Landscape'));
    fireEvent.click(button('OK'));
    expect(onPage).toHaveBeenCalledExactlyOnceWith({ landscape: true, left: 1.4, right: 1.3, top: 1.1, bottom: 1.2 });
  });

  it('takes a custom size as printed', () => {
    const { onPage } = open();
    type(field('Width (in)'), '6');
    expect(screen.getByRole('combobox', { name: 'Paper size' }).value).toBe('custom');
    type(field('Height (in)'), '9');
    fireEvent.click(radio('Landscape'));
    fireEvent.click(button('OK'));
    expect(onPage).toHaveBeenCalledExactlyOnceWith({ paper: 'custom', width: 9, height: 6 });
  });

  it('refuses margins that leave less than an inch of text', () => {
    const { onPage, container } = open();
    type(field('Left margin (in)'), '6.6');
    expect(screen.getByRole('alert').textContent).toMatch(/left and right margins leave less than 1 in/);
    expect(field('Left margin (in)').getAttribute('aria-invalid')).toBe('true');
    expect(button('OK').disabled).toBe(true);
    fireEvent.submit(container.querySelector('form'));
    expect(onPage).not.toHaveBeenCalled();
    type(field('Left margin (in)'), '6.5');
    expect(screen.getByRole('alert').textContent).toBe('');
    expect(button('OK').disabled).toBe(false);
    type(field('Top margin (in)'), '');
    expect(button('OK').disabled).toBe(true);
    type(field('Top margin (in)'), '9.5');
    expect(screen.getByRole('alert').textContent).toMatch(/top and bottom/);
  });

  it('moves focus in, keeps it there and returns it', () => {
    render(<button>Opener</button>);
    button('Opener').focus();
    const { unmount } = open();
    expect(document.activeElement).toBe(field('Top margin (in)'));
    button('OK').focus();
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(document.activeElement).toBe(button('Close'));
    fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(button('OK'));
    unmount();
    expect(document.activeElement).toBe(button('Opener'));
  });
});

describe('Paragraph dialog', () => {
  const open = paragraph => {
    const calls = { onParagraph: vi.fn(), onClose: vi.fn() };
    render(<ParagraphDialog paragraph={paragraph} {...calls} />);
    return calls;
  };
  const special = () => screen.getByRole('combobox', { name: 'Special' });

  it('sends only what changed, and makes room for a hanging line', () => {
    const { onParagraph, onClose } = open({ ...plain, right: 0.123456, before: null });
    expect(field('By (in)').disabled).toBe(true);
    fireEvent.change(special(), { target: { value: 'hanging' } });
    expect(field('By (in)').value).toBe('0.5');
    type(field('By (in)'), '0.75');
    expect(screen.getByRole('alert').textContent).toContain('left indent becomes 0.75 in');
    type(field('Spacing after (pt)'), '12');
    fireEvent.click(button('OK'));
    expect(onParagraph).toHaveBeenCalledExactlyOnceWith({ left: 0.75, firstLine: -0.75, after: 12 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets every field to the document default', () => {
    const { onParagraph } = open({ left: 1, right: 0, firstLine: 0.5, before: 6, after: null });
    expect(special().value).toBe('first');
    fireEvent.click(button('Reset to default'));
    expect(field('Indent left (in)').value).toBe('');
    expect(onParagraph).not.toHaveBeenCalled();
    fireEvent.click(button('OK'));
    expect(onParagraph).toHaveBeenCalledExactlyOnceWith({ left: null, right: null, firstLine: null, before: null });
  });

  it('refuses text that is not a number, but not a negative length from the source', () => {
    const { onParagraph } = open({ ...plain, before: -3 });
    expect(button('OK').disabled).toBe(false);
    type(field('Indent right (in)'), 'x');
    expect(button('OK').disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toMatch(/number from 0/);
    type(field('Indent right (in)'), '0,5');
    fireEvent.click(button('OK'));
    expect(onParagraph).toHaveBeenCalledExactlyOnceWith({ right: 0.5 });
  });
});

describe('rulers', () => {
  // 100 px for each inch of a Letter page.
  const box = (width, height) => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width, height });
  function ruler(page = letter, paragraph = plain) {
    const calls = { onPage: vi.fn(), onParagraph: vi.fn(), onPageSetup: vi.fn() };
    function Host() {
      const [state, setState] = useState({ page, paragraph });
      const change = (key, call) => (patch, gesture) => {
        call(patch, gesture);
        setState(old => ({ ...old, [key]: { ...old[key], ...patch } }));
      };
      return <>
        <PageRuler {...state} {...calls} onPage={change('page', calls.onPage)} onParagraph={change('paragraph', calls.onParagraph)} />
        <VerticalRuler page={state.page} onPage={change('page', calls.onPage)} />
      </>;
    }
    render(<Host />);
    return calls;
  }
  const drag = (name, from, ...path) => {
    const at = value => typeof value === 'number' ? { clientX: value, clientY: value } : { clientX: value[0], clientY: value[0], altKey: true };
    fireEvent(slider(name), Object.assign(new MouseEvent('pointerdown', { bubbles: true, button: 0, ...at(from) }), { pointerId: 1 }));
    for (const value of path) fireEvent(slider(name), new MouseEvent('pointermove', { bubbles: true, ...at(value) }));
    fireEvent(slider(name), new MouseEvent('pointerup', { bubbles: true }));
  };

  it('has a named slider for every handle, and none without a page or paragraph', () => {
    const { container, rerender } = render(<PageRuler page={letter} paragraph={null} />);
    expect(screen.getByRole('group', { name: 'Page ruler in inches' })).toBeTruthy();
    expect(screen.getAllByRole('slider').map(el => el.getAttribute('aria-label'))).toEqual(['Left margin ruler', 'Right margin ruler']);
    rerender(<PageRuler page={letter} paragraph={plain} />);
    for (const name of ['First line indent', 'Hanging indent', 'Left indent', 'Right indent']) expect(slider(name).value).toBe('0');
    rerender(<><PageRuler page={null} paragraph={plain} /><VerticalRuler page={null} /></>);
    expect(container.innerHTML).toBe('');
  });

  it('moves each handle the way of the arrow, in steps of 0.05 in', () => {
    const { onPage, onParagraph } = ruler(letter, { ...plain, left: 0.5, right: 0.5 });
    const press = (name, key, options) => fireEvent.keyDown(slider(name), { key, ...options });
    for (const [name, key, value] of [['Left margin ruler', 'ArrowRight', '1.05'], ['Left margin ruler', 'ArrowDown', '1'], ['Right margin ruler', 'ArrowLeft', '1.05'],
      ['Right margin ruler', 'Home', '0'], ['Top margin ruler', 'ArrowDown', '1.05'], ['Bottom margin ruler', 'ArrowUp', '1.05'], ['Bottom margin ruler', 'PageUp', '1.5'],
      ['First line indent', 'ArrowRight', '0.05'], ['First line indent', 'Home', '-0.5'], ['Right indent', 'ArrowRight', '0.45']]) {
      press(name, key);
      expect(slider(name).value, `${name} ${key}`).toBe(value);
    }
    press('Left indent', 'ArrowLeft'); // The hanging first line is already at the margin.
    expect(slider('Left indent').value).toBe('0.5');
    press('Left margin ruler', 'ArrowRight', { altKey: true });
    expect(onPage).toHaveBeenLastCalledWith({ left: 1.01 }, expect.anything());
    onParagraph.mockClear();
    press('Right indent', 'ArrowLeft');
    press('Right indent', 'ArrowLeft', { repeat: true });
    press('Right indent', 'ArrowLeft');
    const gestures = onParagraph.mock.calls.map(([, gesture]) => gesture);
    expect(gestures[0]).toBe(gestures[1]);
    expect(gestures[2]).not.toBe(gestures[0]);
  });

  it('drags margins in one gesture, snapping to 0.05 in or 0.01 in with Alt, within the limits', () => {
    box(850, 1100);
    const { onPage } = ruler();
    drag('Left margin ruler', 100, 101, 127, 128, 151);
    expect(onPage.mock.calls.map(([patch]) => patch)).toEqual([{ left: 1.25 }, { left: 1.3 }, { left: 1.5 }]);
    expect(new Set(onPage.mock.calls.map(([, gesture]) => gesture)).size).toBe(1);
    drag('Right margin ruler', 750, [727]);
    expect(onPage).toHaveBeenLastCalledWith({ right: 1.23 }, expect.anything());
    drag('Right margin ruler', 727, -900);
    expect(onPage).toHaveBeenLastCalledWith({ right: 6 }, expect.anything());
    drag('Top margin ruler', 100, 60);
    expect(onPage).toHaveBeenLastCalledWith({ top: 0.6 }, expect.anything());
    drag('Bottom margin ruler', 1000, 950);
    expect(onPage).toHaveBeenLastCalledWith({ bottom: 1.5 }, expect.anything());
  });

  it('shows the value and a guide only while dragging, and does not take focus from the page', () => {
    box(850, 1100);
    ruler();
    const left = slider('Left margin ruler');
    fireEvent(left, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 100 }));
    expect(fireEvent.mouseDown(left)).toBe(false);
    fireEvent(left, new MouseEvent('pointermove', { bubbles: true, clientX: 140 }));
    expect(screen.getByText('1.4 in')).toBeTruthy();
    fireEvent(left, new MouseEvent('pointerup', { bubbles: true }));
    expect(screen.queryByText('1.4 in')).toBeNull();
    fireEvent(left, new MouseEvent('pointermove', { bubbles: true, clientX: 200 }));
    expect(left.value).toBe('1.4');
  });

  it('moves the first line alone, the other lines alone, or the whole paragraph', () => {
    box(850, 1100);
    const { onParagraph } = ruler(letter, { ...plain, left: 0.5, firstLine: 0.25 });
    const last = () => onParagraph.mock.lastCall[0];
    drag('First line indent', 175, 125);
    expect(last()).toEqual({ firstLine: -0.25 });
    drag('Left indent', 150, 200);
    expect(last()).toEqual({ left: 1 });
    drag('Hanging indent', 200, 240, 250);
    expect(last()).toEqual({ left: 1.5, firstLine: -0.75 });
    drag('Left indent', 250, 0);
    expect(last()).toEqual({ left: 0.75 });
    drag('Right indent', 750, 700);
    expect(last()).toEqual({ right: 0.5 });
  });

  it('measures indents in the first of two columns', () => {
    box(850, 1100);
    const { onParagraph } = ruler({ ...letter, columns: 2 });
    const edge = 100 + (650 - 100 * 10 / 72.27) / 2;
    expect(parseFloat(slider('Right indent').parentElement.style.left)).toBeCloseTo(edge / 8.5, 3);
    drag('Right indent', edge, 0);
    expect(onParagraph.mock.lastCall[0].right).toBeCloseTo((650 - 100 * 10 / 72.27) / 200 - 0.5, 3);
  });

  it('opens Page Setup on a double-click without changing the page', () => {
    box(850, 1100);
    const { onPage, onPageSetup } = ruler();
    drag('Left margin ruler', 100, 102);
    fireEvent.doubleClick(slider('Left margin ruler'));
    expect(onPageSetup).toHaveBeenCalledTimes(1);
    expect(onPage).not.toHaveBeenCalled();
  });
});

describe('ribbon', () => {
  const ribbon = props => render(<RibbonToolbar enableVisualTopbar actions={{}} ff={{ showNewPage: true }} {...props} />);
  const tab = name => screen.getByRole('tab', { name });

  it('shows the panel in a Layout tab between Insert and View, and reopens there', () => {
    const { unmount } = ribbon({ layoutPanel: <p>Panel</p> });
    expect(screen.getAllByRole('tab').map(el => el.textContent)).toEqual(['Home', 'Insert', 'Layout', 'View']);
    fireEvent.click(tab('Layout'));
    expect(screen.getByRole('tabpanel', { name: 'Layout' }).textContent).toBe('Panel');
    unmount();
    const second = ribbon({ layoutPanel: <p>Panel</p> });
    expect(tab('Layout').getAttribute('aria-selected')).toBe('true');
    second.unmount();
    ribbon();
    expect(screen.queryByRole('tab', { name: 'Layout' })).toBeNull();
    expect(screen.getByRole('tabpanel', { name: 'Home' })).toBeTruthy();
  });

  it('switches the ruler on the View tab', () => {
    const onShowRulerChange = vi.fn();
    ribbon({ showRuler: true, onShowRulerChange });
    fireEvent.click(tab('View'));
    const box = within(screen.getByLabelText('Show')).getByRole('checkbox', { name: 'Ruler' });
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(onShowRulerChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('keeps the page break as the only page command on the Insert tab', () => {
    ribbon();
    fireEvent.click(tab('Insert'));
    expect(within(screen.getByLabelText('Pages')).getByRole('button', { name: /Page Break/ })).toBeTruthy();
  });
});
