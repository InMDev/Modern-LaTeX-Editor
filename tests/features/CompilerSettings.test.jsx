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

  it('allows changing compilation mode and saves to localStorage', async () => {
    render(<LiveLatexEditor />);
    
    // Open Settings Modal
    fireEvent.click(await screen.findByRole('button', { name: /file/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /settings/i }));

    // Verify default state
    const remoteRadio = screen.getByLabelText(/Remote Server/i);
    const localRadio = screen.getByLabelText(/Local Compiler/i);
    expect(screen.getByLabelText(/In-Browser WASM/i).checked).toBe(true);
    expect(remoteRadio.checked).toBe(false);
    expect(localRadio.checked).toBe(false);

    // Select Local Compiler
    fireEvent.click(localRadio);
    expect(localRadio.checked).toBe(true);
    expect(remoteRadio.checked).toBe(false);

    // Verify localStorage updated
    expect(localStorage.getItem('texure.compilerMode')).toBe('local');

    // Verify helper URL input is rendered
    const urlInput = screen.getByPlaceholderText('http://localhost:5001');
    expect(urlInput).toBeTruthy();
    expect(urlInput.value).toBe('http://localhost:5001');

    // Change helper URL
    fireEvent.change(urlInput, { target: { value: 'http://localhost:8080' } });
    expect(localStorage.getItem('texure.localCompilerUrl')).toBe('http://localhost:8080');

    // Close Modal
    fireEvent.click(screen.getByRole('button', { name: /done/i }));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });

  it('routes compilation request to local compiler when selected', async () => {
    // Stub local compiler mode in localStorage initially
    localStorage.setItem('texure.compilerMode', 'local');
    localStorage.setItem('texure.localCompilerUrl', 'http://localhost:9999');

    // Mock successful compiler compile response
    global.fetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'success', result: 'AQID', log: 'Compiled successfully.' }),
      text: async () => JSON.stringify({ status: 'success', result: 'AQID', log: 'Compiled successfully.' })
    });

    render(<LiveLatexEditor />);

    // Click Export PDF, which triggers export PDF compilation
    const fileMenuButton = await screen.findByRole('button', { name: /file/i });
    fireEvent.click(fileMenuButton);
    const exportOption = screen.getByRole('menuitem', { name: /export pdf/i });
    
    // Create element mock downloads
    const createURLMock = vi.fn(() => 'blob:mock-pdf');
    global.URL.createObjectURL = createURLMock;
    global.URL.revokeObjectURL = vi.fn();

    fireEvent.click(exportOption);

    await waitFor(() => {
      // Should query the configured local compiler URL
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('http://localhost:9999/compile'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' })
        })
      );
    });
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

  it('displays instructions when local compiler connection fails', async () => {
    localStorage.setItem('texure.compilerMode', 'local');
    localStorage.setItem('texure.localCompilerUrl', 'http://localhost:5001');

    // Mock connection failure (offline)
    global.fetch.mockRejectedValueOnce(new Error('Connection refused'));

    render(<LiveLatexEditor />);

    // Trigger export to check error modal message contents
    const fileMenuButton = await screen.findByRole('button', { name: /file/i });
    fireEvent.click(fileMenuButton);
    const exportOption = screen.getByRole('menuitem', { name: /export pdf/i });
    fireEvent.click(exportOption);

    await waitFor(() => {
      expect(screen.getByText('LaTeX Compiler Log')).toBeTruthy();
      expect(screen.getByText(/bundled scripts\/local-compiler.js is not sandboxed/i)).toBeTruthy();
      expect(screen.getByText(/Failed to contact local compiler/i)).toBeTruthy();
    });
  });
});
