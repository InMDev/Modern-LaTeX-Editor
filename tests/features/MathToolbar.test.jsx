import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import MathToolbar from '../../src/features/Math/MathToolbar.jsx';

describe('MathToolbar', () => {
  it('renders the header label', () => {
    render(<MathToolbar onInsert={() => {}} katexLoaded={false} />);
    expect(screen.getByText('Equation Tools')).toBeTruthy();
  });

  it('does not show zoom controls when zoom props are missing', () => {
    render(<MathToolbar onInsert={() => {}} katexLoaded={false} />);
    expect(screen.queryByTitle('Zoom Out')).toBeNull();
    expect(screen.queryByTitle('Zoom In')).toBeNull();
    expect(screen.queryByTitle('Reset Zoom')).toBeNull();
  });

  it('shows zoom controls and clamps/rounds zoom changes', () => {
    const onZoomChange = vi.fn();
    render(<MathToolbar onInsert={() => {}} katexLoaded={false} zoom={1} onZoomChange={onZoomChange} />);

    fireEvent.mouseDown(screen.getByTitle('Zoom Out'));
    expect(onZoomChange).toHaveBeenCalledWith(0.9);

    fireEvent.mouseDown(screen.getByTitle('Zoom In'));
    expect(onZoomChange).toHaveBeenCalledWith(1.1);

    fireEvent.mouseDown(screen.getByTitle('Reset Zoom'));
    expect(onZoomChange).toHaveBeenCalledWith(1);
  });

  it('clamps zoom within bounds', () => {
    const onZoomChange = vi.fn();
    const { rerender } = render(<MathToolbar onInsert={() => {}} katexLoaded={false} zoom={0.5} onZoomChange={onZoomChange} />);
    fireEvent.mouseDown(screen.getByTitle('Zoom Out'));
    expect(onZoomChange).toHaveBeenCalledWith(0.5);

    rerender(<MathToolbar onInsert={() => {}} katexLoaded={false} zoom={2} onZoomChange={onZoomChange} />);
    fireEvent.mouseDown(screen.getByTitle('Zoom In'));
    expect(onZoomChange).toHaveBeenCalledWith(2);
  });

  it('invokes onInsert for structure symbol', () => {
    const onInsert = vi.fn();
    render(<MathToolbar onInsert={onInsert} katexLoaded={false} />);
    const btn = screen.getByTitle('Superscript');
    fireEvent.mouseDown(btn); // component listens onMouseDown
    expect(onInsert).toHaveBeenCalledWith('^{}');
    expect(btn.getAttribute('title')).toBe('Superscript');
    expect(btn.className).toContain('w-10');
  });

  it('switches groups and inserts greek symbol', () => {
    const onInsert = vi.fn();
    render(<MathToolbar onInsert={onInsert} katexLoaded={false} />);
    const greekTab = screen.getByRole('button', { name: 'Greek' });
    fireEvent.click(greekTab);
    const alphaBtn = screen.getByTitle('\\alpha');
    fireEvent.mouseDown(alphaBtn);
    expect(onInsert).toHaveBeenCalledWith('\\alpha');
    expect(alphaBtn.getAttribute('title')).toBe('\\alpha');
    expect(alphaBtn.className).toContain('w-8');
  });

  it('prevents default mouse down on group tabs', () => {
    render(<MathToolbar onInsert={() => {}} katexLoaded={false} />);
    const greekTab = screen.getByRole('button', { name: 'Greek' });
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    greekTab.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('uses wider spacing and matrix button padding in multidim group', () => {
    const onInsert = vi.fn();
    const { container } = render(<MathToolbar onInsert={onInsert} katexLoaded={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Multi dimension' }));

    // gap-2 applies only for multidim
    const symbolRow = container.querySelector('div.flex.flex-wrap');
    expect(symbolRow.className).toContain('gap-2');

    const vectorBtn = screen.getByTitle('Vector');
    fireEvent.mouseDown(vectorBtn);
    expect(onInsert).toHaveBeenCalledWith('\\vec{}');
    expect(vectorBtn.className).toContain('px-3');
  });

  it('renders previews with the bundled KaTeX package', () => {
    render(<MathToolbar onInsert={() => {}} katexLoaded={true} />);
    expect(screen.getByTitle('Superscript').querySelector('.katex')).not.toBeNull();
  });

  it('falls back to a label when previews are disabled', () => {
    render(<MathToolbar onInsert={() => {}} katexLoaded={false} />);
    expect(screen.getByTitle('Superscript').querySelector('.katex')).toBeNull();
  });
});
