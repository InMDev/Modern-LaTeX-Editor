import { inflateSync, constants as zlibConstants } from 'node:zlib';

function pdfText(buffer) {
  const raw = buffer.toString('latin1');
  const parts = [raw];
  const streamPattern = /(?<!end)stream\r?\n/g;
  let match;
  while ((match = streamPattern.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end === -1) break;
    try {
      parts.push(inflateSync(buffer.subarray(start, end), { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('latin1'));
    } catch { /* not a Flate stream */ }
    streamPattern.lastIndex = end + 'endstream'.length;
  }
  const text = parts.join('\n');
  const utf16Hex = [...text.matchAll(/<FEFF([0-9A-Fa-f]+)>/g)]
    .map(([, hex]) => Buffer.from(hex.slice(0, hex.length - (hex.length % 4)), 'hex').swap16().toString('utf16le'));
  // PDF literal strings encode spaces and UTF-16 bytes as octal escapes.
  const decodedLiteral = text.replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))).replace(/\x00/g, '');
  return [text, decodedLiteral, ...utf16Hex].join('\n');
}

export function inspectPdf(buffer) {
  const text = pdfText(buffer);
  return {
    header: buffer.subarray(0, 5).toString('latin1'),
    size: buffer.length,
    hasEof: buffer.subarray(-1024).toString('latin1').includes('%%EOF'),
    hasPage: /\/Type\s*\/Page\b/.test(text),
    text,
  };
}
