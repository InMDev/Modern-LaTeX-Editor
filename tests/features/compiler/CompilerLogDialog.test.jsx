import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import CompilerLogDialog from '../../../src/features/compiler/CompilerLogDialog.jsx';

const renderDialog = (props = {}) => {
  const onClose = vi.fn();
  render(
    <CompilerLogDialog
      loading={false}
      compilerMode="remote"
      compileSummary=""
      logText=""
      onClose={onClose}
      {...props}
    />,
  );
  return onClose;
};

describe('CompilerLogDialog', () => {
  it('shows the title and the log text when loaded', () => {
    const logText = 'This is pdfTeX\n! Undefined control sequence.\nl.3 \\foo';
    renderDialog({ logText });
    expect(screen.getByText('LaTeX Compiler Log')).toBeTruthy();
    const pre = document.querySelector('pre');
    expect(pre.textContent).toBe(logText);
    expect(screen.queryByText('Fetching log…')).toBeNull();
  });

  it('shows error text passed as the log', () => {
    renderDialog({ logText: 'Failed to fetch log: Network error' });
    expect(screen.getByText('Failed to fetch log: Network error')).toBeTruthy();
  });

  it.each(['remote', 'local'])('shows a fetching message while loading in %s mode', (compilerMode) => {
    renderDialog({ loading: true, compilerMode, compileSummary: 'ignored', logText: 'old log' });
    expect(screen.getByText('Fetching log…')).toBeTruthy();
    expect(screen.queryByText('ignored')).toBeNull();
    expect(document.querySelector('pre')).toBeNull();
  });

  it('shows the compile summary while loading in wasm mode', () => {
    renderDialog({ loading: true, compilerMode: 'wasm', compileSummary: 'Downloading compiler 12/238 MB' });
    expect(screen.getByText('Downloading compiler 12/238 MB')).toBeTruthy();
  });

  it('falls back to Compiling… in wasm mode without a summary', () => {
    renderDialog({ loading: true, compilerMode: 'wasm', compileSummary: '' });
    expect(screen.getByText('Compiling…')).toBeTruthy();
  });

  it('closes from the header icon and the footer button', () => {
    const onClose = renderDialog({ logText: 'ok' });
    const buttons = screen.getAllByRole('button', { name: 'Close' });
    expect(buttons).toHaveLength(2);
    buttons.forEach((button) => fireEvent.click(button));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
