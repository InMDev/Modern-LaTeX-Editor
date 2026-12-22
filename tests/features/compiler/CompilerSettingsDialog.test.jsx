import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CompilerSettingsDialog from '../../../src/features/compiler/CompilerSettingsDialog';
import { COMPILER_NOTICE_URL } from '../../../src/features/compiler/useCompilerPreferences';

afterEach(cleanup);

function renderSettings(overrides = {}) {
  const props = {
    compilerMode: 'wasm',
    onSelectCompilerMode: vi.fn(),
    localCompilerUrl: 'http://localhost:7777',
    onLocalCompilerUrlChange: vi.fn(),
    autosaveEnabled: true,
    onToggleAutosave: vi.fn(),
    onShowLogs: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<CompilerSettingsDialog {...props} />);
  return props;
}

describe('compiler settings dialog', () => {
  it('reflects the active mode and delegates each compiler choice', () => {
    const props = renderSettings({ compilerMode: 'local' });
    expect(screen.getByRole('radio', { name: /Local Compiler/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /In-Browser WASM/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Remote Server/ }));
    expect(props.onSelectCompilerMode.mock.calls).toEqual([['wasm'], ['remote']]);
  });

  it('passes local URL edits back to the preference owner', () => {
    const props = renderSettings({ compilerMode: 'local' });
    const input = screen.getByPlaceholderText('http://localhost:5001');
    expect(input.value).toBe('http://localhost:7777');
    fireEvent.change(input, { target: { value: 'http://localhost:8888' } });
    expect(props.onLocalCompilerUrlChange).toHaveBeenCalledWith('http://localhost:8888');
    expect(screen.getByText(/accepts unauthenticated requests/)).toBeTruthy();
  });

  it('hides the local URL outside local mode and keeps the license link', () => {
    const props = renderSettings();
    expect(screen.queryByPlaceholderText('http://localhost:5001')).toBeNull();
    expect(screen.getByRole('link', { name: 'Licenses and source' }).getAttribute('href')).toBe(COMPILER_NOTICE_URL);
    fireEvent.click(screen.getByRole('radio', { name: /Local Compiler/ }));
    expect(props.onSelectCompilerMode).toHaveBeenCalledWith('local');
  });

  it('reflects autosave and delegates toggling it and opening logs', () => {
    const props = renderSettings();
    const autosave = screen.getByRole('checkbox', { name: 'Autosave' });
    expect(autosave.checked).toBe(true);
    fireEvent.click(autosave);
    expect(props.onToggleAutosave).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Show logs' }));
    expect(props.onShowLogs).toHaveBeenCalledOnce();
  });

  it('shows the storage error and disables autosave without hiding logs', () => {
    const props = renderSettings({ autosaveDisabled: true, autosaveProblem: 'Browser storage is unavailable.' });
    const autosave = screen.getByRole('checkbox', { name: 'Autosave' });
    expect(autosave.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toMatch(/storage is unavailable/);
    expect(screen.getByRole('button', { name: 'Show logs' }).disabled).toBe(false);
    expect(props.onToggleAutosave).not.toHaveBeenCalled();
  });

  it('closes from either the header or Done', () => {
    const props = renderSettings();
    fireEvent.click(screen.getByTitle('Close'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
