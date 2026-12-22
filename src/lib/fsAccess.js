export const isOpenFilePickerSupported = () => {
  // @ts-ignore
  return typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function';
};

export const pickTexFile = async () => {
  if (!isOpenFilePickerSupported()) {
    throw new Error('File picker not supported in this browser/context.');
  }
  // @ts-ignore
  const handles = await window.showOpenFilePicker({
    multiple: false,
    types: [
      {
        description: 'LaTeX / Text',
        accept: {
          'text/plain': ['.tex', '.txt'],
          'application/x-tex': ['.tex'],
        },
      },
    ],
  });
  return handles?.[0] || null;
};

export const writeFileText = async (fileHandle, text) => {
  // Some browsers gate by permissions; attempt politely.
  try {
    // @ts-ignore
    if (typeof fileHandle.requestPermission === 'function') {
      // @ts-ignore
      await fileHandle.requestPermission({ mode: 'readwrite' });
    }
  } catch { /* ignore */ }

  const writable = await fileHandle.createWritable();
  await writable.write(text);
  await writable.close();
};
