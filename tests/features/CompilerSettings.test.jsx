import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import LiveLatexEditor from '../../src/App.jsx';
import { compileLatexInBrowser } from '../../src/lib/browserCompiler';

vi.mock('../../src/lib/browserCompiler', () => ({
  compileLatexInBrowser: vi.fn(),
  BROWSER_COMPILER_FIRST_LOAD_MB: 238,
}));

// Mock getSelection
global.window.getSelection = () => ({
  rangeCount: 0,
  removeAllRanges: vi.fn(),
  addRange: vi.fn(),
  toString: () => '',
});

// Mock document.execCommand
global.document.execCommand = vi.fn();

// Mock fetch
global.fetch = vi.fn();

describe('CompilerSettings Integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
  });

  it('renders settings option in File dropdown and opens settings modal', async () => {
    render(<LiveLatexEditor />);
    
    // Open File Dropdown
    const fileMenuButton = await screen.findByRole('button', { name: /file/i });
    fireEvent.click(fileMenuButton);

    // Click Settings option
    const settingsOption = screen.getByRole('menuitem', { name: /settings/i });
    fireEvent.click(settingsOption);

    // Expect settings modal to be open
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByText('Compilation Engine')).toBeTruthy();
  });

  it('describes the in-browser compiler and offers no other', async () => {
    render(<LiveLatexEditor />);
    fireEvent.click(await screen.findByRole('button', { name: /file/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /settings/i }));

    expect(screen.getByRole('region', { name: 'Compilation Engine' }).textContent).toMatch(/In-Browser WASM/);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/Local Compiler|Remote Server/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /done/i }));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });

  it.each(['local', 'remote'])('compiles in the browser when %s was saved by an older version', async (mode) => {
    localStorage.setItem('texure.compilerMode', mode);
    localStorage.setItem('texure.localCompilerUrl', 'http://localhost:9999');
    compileLatexInBrowser.mockResolvedValue({ pdf: new Blob(['%PDF-']), log: 'Success' });
    global.URL.createObjectURL = vi.fn(() => 'blob:mock-pdf');
    global.URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<LiveLatexEditor />);
    fireEvent.click(await screen.findByRole('button', { name: /file/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /export pdf/i }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(compileLatexInBrowser).toHaveBeenCalledOnce();
    expect(global.fetch).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('shows browser compiler download progress while exporting', async () => {
    localStorage.setItem('texure.compilerMode', 'wasm');
    let finish;
    compileLatexInBrowser.mockImplementation((_source, { onProgress }) => {
      onProgress({ phase: 'download', percent: 42 });
      return new Promise((resolve) => { finish = resolve; });
    });
    global.URL.createObjectURL = vi.fn(() => 'blob:mock-pdf');
    global.URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<LiveLatexEditor />);
    fireEvent.click(await screen.findByRole('button', { name: /file/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /export pdf/i }));
    expect((await screen.findByRole('status')).textContent).toBe('Downloading compiler… 42%');
    finish({ pdf: new Blob(['%PDF-']), log: 'Success' });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    click.mockRestore();
  });
});
