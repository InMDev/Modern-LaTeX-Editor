const MAX_CHARACTERS = 250_000;
const MAX_LINES = 5000;
const MAX_CELLS = 1_000_000;
const lines = (source) => source.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || [];

export function compareSource(saved, current) {
  if (saved === current) return { status: 'identical', rows: [] };
  const tooLarge = { status: 'too-large', rows: [] };
  if (saved.length > MAX_CHARACTERS || current.length > MAX_CHARACTERS) return tooLarge;
  const oldLines = lines(saved);
  const newLines = lines(current);
  if (oldLines.length + newLines.length > MAX_LINES) return tooLarge;

  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) { oldEnd--; newEnd--; }
  const width = newEnd - start + 1;
  const height = oldEnd - start + 1;
  if (width * height > MAX_CELLS) return tooLarge;
  const matches = new Uint16Array(width * height);
  for (let i = height - 2; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      matches[i * width + j] = oldLines[start + i] === newLines[start + j]
        ? 1 + matches[(i + 1) * width + j + 1]
        : Math.max(matches[(i + 1) * width + j], matches[i * width + j + 1]);
    }
  }
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  const append = (kind, text) => rows.push({ kind, oldLine: kind === 'add' ? null : ++oldLine,
    newLine: kind === 'remove' ? null : ++newLine, text });
  for (let i = 0; i < start; i++) append('context', oldLines[i]);
  let i = start;
  let j = start;
  while (i < oldEnd || j < newEnd) {
    if (i < oldEnd && j < newEnd && oldLines[i] === newLines[j]) { append('context', oldLines[i++]); j++; }
    else if (j === newEnd || (i < oldEnd && matches[(i - start + 1) * width + j - start] >= matches[(i - start) * width + j - start + 1])) {
      append('remove', oldLines[i++]);
    } else append('add', newLines[j++]);
  }
  while (i < oldLines.length) { append('context', oldLines[i++]); j++; }
  return { status: 'changed', rows };
}
