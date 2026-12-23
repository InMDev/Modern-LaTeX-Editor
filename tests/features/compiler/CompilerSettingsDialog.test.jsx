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
  it('states the only compiler as information, with its license link', () => {
    renderSettings();
    expect(screen.getByRole('region', { name: 'Compilation Engine' }).textContent).toMatch(/In-Browser WASM/);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('link', { name: 'Licenses and source' }).getAttribute('href')).toBe(COMPILER_NOTICE_URL);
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
