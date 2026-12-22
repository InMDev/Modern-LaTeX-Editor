import { validateProject } from './project';

const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ZIP's stored method keeps original bytes and UTF-8 paths without a compression dependency.
export function projectZip(project) {
  validateProject(project);
  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  if (project.files.length >= 65535) throw new Error('Project exceeds the ZIP32 file count limit.');
  for (const { path, content } of project.files) {
    const name = encoder.encode(path);
    const data = typeof content === 'string' ? encoder.encode(content) : content;
    if (name.length > 65535) throw new Error('Path exceeds the ZIP32 filename limit: ' + path);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x21, true); // 1980-01-01, earliest ZIP date
    local.setUint32(14, crc32(data), true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    files.push(local.buffer, name, data);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    directory.push(central.buffer, name);
    offset += local.byteLength + name.length + data.length;
    directorySize += central.byteLength + name.length;
    if (offset + directorySize >= 0xffffffff) throw new Error('Project exceeds the ZIP32 size limit.');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, project.files.length, true);
  end.setUint16(10, project.files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end.buffer], { type: 'application/zip' });
}
