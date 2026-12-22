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

// pdfTeX writes each line as `x y Td [(...)k(...)]TJ` with Td relative to the previous line start inside BT/ET.
export function pdfLines(buffer) {
  const raw = buffer.toString('latin1');
  const streams = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    try {
      streams.push(inflateSync(buffer.subarray(start, end), { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('latin1'));
    } catch { /* not a deflated stream */ }
  }
  const lines = [];
  for (const s of streams.filter((t) => /\bBT\b/.test(t))) {
    let x = 0; let y = 0; const nums = []; let strings = null;
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (/\s/.test(c)) { i += 1; continue; }
      if (c === '(') {
        let depth = 1; let out = ''; i += 1;
        while (i < s.length && depth) {
          const ch = s[i];
          if (ch === '\\') { const oct = s.slice(i + 1).match(/^[0-7]{1,3}/); if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += 1 + oct[0].length; } else { out += s[i + 1]; i += 2; } continue; }
          if (ch === '(') depth += 1;
          if (ch === ')' && --depth === 0) { i += 1; break; }
          out += ch; i += 1;
        }
        if (strings) strings.push(out); else lines.push({ x, y, text: out });
        continue;
      }
      if (c === '[') { strings = []; i += 1; continue; }
      if (c === ']') { i += 1; continue; }
      const tok = s.slice(i).match(/^[^\s()[\]<>/]+|^\/[^\s()[\]<>/]*|^<[^>]*>|^./)[0];
      i += tok.length;
      if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(tok)) { nums.push(Number(tok)); continue; }
      if (tok === 'BT') { x = 0; y = 0; }
      else if (tok === 'Td' || tok === 'TD') { x += nums.at(-2); y += nums.at(-1); }
      else if (tok === 'Tm') { x = nums.at(-2); y = nums.at(-1); }
      else if (tok === 'TJ' && strings) { lines.push({ x, y, text: strings.join('') }); strings = null; }
      nums.length = 0;
    }
  }
  return lines;
}
