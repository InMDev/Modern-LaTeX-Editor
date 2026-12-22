import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { documentOutline } from '../../src/lib/customLatex';
import SourceNavigator from '../../src/features/source/SourceNavigator';
import SourceLinkMenu from '../../src/features/source/SourceLinkMenu';
import { useSourceSearch } from '../../src/features/source/useSourceSearch';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps document hierarchy, match controls and source destinations available by keyboard', () => {
  const source = '\\chapter{Book}\\section{Topic}\\label{intro}\\ref{intro}';
  const outline = documentOutline(source);
  const navigate = vi.fn();
  const onClose = vi.fn();
  const search = { query: 'Topic', matches: [{ start: 22, end: 27 }], active: 0, regex: false,
    setQuery: vi.fn(), setRegex: vi.fn(), move: vi.fn(), replace: vi.fn() };
  render(<SourceNavigator {...{ outline, navigate, onClose, search }} position={14} />);
  const button = name => screen.getByRole('button', { name });
  expect(button('Topic').getAttribute('aria-current')).toBe('location');
  fireEvent.click(button('Collapse Book'));
  expect(screen.queryByRole('button', { name: 'Topic' })).toBeNull();
  fireEvent.click(button('Expand Book'));
  fireEvent.click(button('Topic'));
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining(outline.headings[1]));
  fireEvent.click(button('\\ref{intro}'));
  expect(navigate).toHaveBeenLastCalledWith({ start: outline.links[1].keyStart, end: outline.links[1].keyEnd });
  expect(screen.getByRole('status').textContent).toBe('Match 1 of 1');
  fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'other' } });
  fireEvent.click(screen.getByRole('checkbox'));
  expect(search.setQuery).toHaveBeenCalledWith('other');
  expect(search.setRegex).toHaveBeenCalledWith(true);
  fireEvent.click(button('Previous match'));
  fireEvent.click(button('Next match'));
  expect(search.move.mock.calls).toEqual([[-1], [1]]);
  fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: '$&' } });
  fireEvent.click(button('Replace'));
  fireEvent.click(button('Replace all'));
  expect(search.replace.mock.calls).toEqual([['$&', search.matches[0]], ['$&']]);
  fireEvent.keyDown(screen.getByLabelText('Find'), { key: 'Escape' });
  expect(onClose).toHaveBeenCalled();
});

it('moves through reference targets, closes and restores focus on Escape', () => {
  const source = '\\label{a}\n\\ref{a}\n\\pageref{a}';
  const targets = documentOutline(source).links.slice(1);
  const onClose = vi.fn();
  const navigate = vi.fn();
  render(<SourceLinkMenu menu={{ x: 0, y: 0, targets }} {...{ source, onClose, navigate }} />);
  const [first, second] = screen.getAllByRole('menuitem');
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(second);
  fireEvent.keyDown(second, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledWith(true);
  fireEvent.click(second);
  expect(navigate).toHaveBeenCalledWith({ start: targets[1].keyStart, end: targets[1].keyEnd });
  fireEvent.pointerDown(document.body);
  expect(onClose).toHaveBeenCalledWith();
});

it('terminates stale searches and replacements, reports stalled queries and recovers', () => {
  vi.useFakeTimers();
  const workers = [];
  class WorkerStub {
    constructor() { workers.push(this); }
    terminate = vi.fn();
    postMessage = vi.fn();
  }
  vi.stubGlobal('Worker', WorkerStub);
  const apply = vi.fn();
  const { result, rerender } = renderHook(({ source, query }) => useSourceSearch(source, query, true, apply),
    { initialProps: { source: 'aa', query: 'a' } });
  const first = workers.at(-1);
  const matches = [{ start: 0, end: 1 }];
  act(() => first.onmessage({ data: { matches } }));
  expect(result.current.matches).toBe(matches);
  act(() => result.current.replace('r', matches[0]));
  expect(first.postMessage).toHaveBeenLastCalledWith({ source: 'aa', query: 'a', regex: true, replacement: 'r', match: matches[0] });
  rerender({ source: 'Changed during replacement', query: 'slow' });
  expect(first.onmessage).toBeNull();
  expect(first.terminate).toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(2001));
  expect(result.current.error).toContain('timed out');
  expect(workers.at(-1).terminate).toHaveBeenCalled();
  rerender({ source: 'abc', query: '[' });
  act(() => workers.at(-1).onmessage({ data: { error: 'Invalid expression' } }));
  expect(result.current.error).toBe('Invalid expression');
  rerender({ source: 'abc', query: 'c' });
  act(() => workers.at(-1).onmessage({ data: { updated: 'abd', match: { start: 2, end: 3 } } }));
  expect(apply).toHaveBeenCalledWith('abd', { start: 2, end: 3 });
  act(() => workers.at(-1).onerror());
  expect(result.current.error).toContain('unavailable');
  rerender({ source: 'abc', query: '' });
  expect(result.current.matches).toEqual([]);
  expect(result.current.error).toBeUndefined();
});
