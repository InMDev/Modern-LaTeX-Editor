import { describe, it, expect, vi } from 'vitest';
import {
  isOpenFilePickerSupported,
  pickTexFile,
  writeFileText,
} from '../../src/lib/fsAccess';

describe('fsAccess', () => {
  it('detects open file picker support', () => {
    const original = window.showOpenFilePicker;
    try {
      // @ts-ignore
      delete window.showOpenFilePicker;
      expect(isOpenFilePickerSupported()).toBe(false);
      // @ts-ignore
      window.showOpenFilePicker = () => {};
      expect(isOpenFilePickerSupported()).toBe(true);
    } finally {
      window.showOpenFilePicker = original;
    }
  });

  it('pickTexFile throws when unsupported and returns the first handle when supported', async () => {
    const original = window.showOpenFilePicker;
    try {
      // @ts-ignore
      delete window.showOpenFilePicker;
      await expect(pickTexFile()).rejects.toThrow(/not supported/i);

      const handle = { kind: 'file', name: 'a.tex' };
      const showOpenFilePicker = vi.fn(async () => [handle]);
      // @ts-ignore
      window.showOpenFilePicker = showOpenFilePicker;
      const out = await pickTexFile();
      expect(out).toBe(handle);
      expect(showOpenFilePicker).toHaveBeenCalledWith(
        expect.objectContaining({
          multiple: false,
          types: expect.any(Array),
        })
      );
    } finally {
      window.showOpenFilePicker = original;
    }
  });

  it('pickTexFile returns null when no handle is selected', async () => {
    const original = window.showOpenFilePicker;
    try {
      // @ts-ignore
      window.showOpenFilePicker = vi.fn(async () => []);
      expect(await pickTexFile()).toBeNull();
      // @ts-ignore
      window.showOpenFilePicker = vi.fn(async () => undefined);
      expect(await pickTexFile()).toBeNull();
    } finally {
      window.showOpenFilePicker = original;
    }
  });

  it('writeFileText requests permission when available and always writes/close', async () => {
    const writable = { write: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    const fileHandle = {
      requestPermission: vi.fn(async () => 'granted'),
      createWritable: vi.fn(async () => writable),
    };

    await writeFileText(fileHandle, 'x');
    expect(fileHandle.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(fileHandle.createWritable).toHaveBeenCalledTimes(1);
    expect(writable.write).toHaveBeenCalledWith('x');
    expect(writable.close).toHaveBeenCalledTimes(1);
  });

  it('writeFileText ignores permission errors', async () => {
    const writable = { write: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    const fileHandle = {
      requestPermission: vi.fn(async () => { throw new Error('nope'); }),
      createWritable: vi.fn(async () => writable),
    };

    await writeFileText(fileHandle, 'y');
    expect(fileHandle.createWritable).toHaveBeenCalledTimes(1);
    expect(writable.write).toHaveBeenCalledWith('y');
    expect(writable.close).toHaveBeenCalledTimes(1);
  });

  it('writeFileText works when requestPermission is unavailable', async () => {
    const writable = { write: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    const fileHandle = {
      createWritable: vi.fn(async () => writable),
    };

    await writeFileText(fileHandle, 'z');
    expect(fileHandle.createWritable).toHaveBeenCalledTimes(1);
    expect(writable.write).toHaveBeenCalledWith('z');
    expect(writable.close).toHaveBeenCalledTimes(1);
  });
});
