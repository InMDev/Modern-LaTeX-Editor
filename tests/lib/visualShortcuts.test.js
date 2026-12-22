import { afterEach, expect, it, vi } from 'vitest';
import { visualShortcut } from '../../src/lib/visualShortcuts';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['MacIntel', 'metaKey', 'ctrlKey'],
  ['Win32', 'ctrlKey', 'metaKey'],
  ['Linux x86_64', 'ctrlKey', 'metaKey'],
])('uses the platform text shortcuts on %s', (platform, modifier, other) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const press = (key, options = {}) => visualShortcut(new KeyboardEvent('keydown', { key, [modifier]: true, ...options }));
  for (const [key, command] of Object.entries({ b: 'bold', i: 'italic', u: 'underline', e: 'inlineCode', z: 'undo' })) {
    expect(press(key)).toBe(command);
  }
  expect(press('Z', { shiftKey: true })).toBe('redo');
  expect(visualShortcut(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }))).toBe('redo');
  for (const extra of [{ shiftKey: true }, { altKey: true }, { isComposing: true }, { [other]: true },
    { [modifier]: false, [other]: true }, { [modifier]: false }]) {
    expect(press('b', extra)).toBeNull();
  }
  const handled = new KeyboardEvent('keydown', { key: 'b', [modifier]: true, cancelable: true });
  handled.preventDefault();
  expect(visualShortcut(handled)).toBeNull();
});
