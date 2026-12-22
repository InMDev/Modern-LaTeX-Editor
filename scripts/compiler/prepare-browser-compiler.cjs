#!/usr/bin/env node
// Download only a pinned, verified release. The generated assets are not tracked by git.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { spawnSync } = require('node:child_process');

const release = 'https://github.com/TeXlyre/texlyre-busytex/releases/download/assets-v1.4.1/busytex-assets.tar.gz';
const archiveHash = '4f63731fe4ec9238d877846074ab424350add6f6e956944def389e6752d2c78b';
const files = {
  'busytex_biber.js': 'e1a3ff55a120e392d3a7ef27f1bff1978c7a9d5978999296e39e1cfeac01d923',
  'busytex_pipeline.js': '60dd3820d4ce38423d53ce618f3554f8bedcbf0f340e4e2a55739fc87c4f827d',
  'busytex_worker.js': '80eca56a2eb015bdfbebff26e539dd793407b73b6c1cd351170e6fdb6e17c39a',
  'busytex.js': '875b87795162cb26b15bd93cffa2e8739bcb900d623ab904029b39402508a1a4',
  'busytex.wasm': '8d1988fc58cd1611c3cbd6bd986c3e607e5ff44f1d94252207ff7aae4cee72e0',
  'texlive-recommended.data': '7a912aa15f9e534b1948566771bf2510ca704fab3c3fdece7f75bc6558525a92',
  'texlive-recommended.js': '4354ad2040462400ca856e595cec970509c95f8d2ac87fb3e06e0e17ffc9033a',
  'versions.txt': '6c7fc394e74e3cc9182c8f689dcb976970fcf9ad594b1749c61e085cf38bedc5',
};
const target = path.resolve(__dirname, '../../public/browser-compiler/busytex');

async function hash(file) {
  const digest = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
async function valid(dir) {
  try {
    for (const [name, expected] of Object.entries(files)) {
      if (await hash(path.join(dir, name)) !== expected) return false;
    }
    return true;
  } catch { return false; }
}
// BusyTeX accepts project files alongside main.tex. Keep the unmodified package available offline.
async function prepareSiunitx() {
  const archive = path.join(__dirname, 'siunitx-3.6.8.tar.xz');
  if (await hash(archive) !== '6c4262d2c3f6c60f125fb7a56a1ad78ed5d2e9d3be7539ff8a97507b7d29172a') {
    throw new Error('Bundled siunitx archive checksum mismatch.');
  }
  const names = ['siunitx.sty', 'siunitx-v2.sty', 'siunitx-abbreviations.cfg', 'siunitx-binary.cfg', 'siunitx-version-1.cfg'];
  const runtime = names.map(name => {
    const entry = spawnSync('tar', ['-xOf', archive, `tex/latex/siunitx/${name}`], { encoding: 'utf8' });
    if (entry.error || entry.status !== 0) throw new Error(`Could not extract ${name} from the siunitx archive.`);
    return { path: name, content: entry.stdout };
  });
  await fsp.mkdir(target, { recursive: true });
  const bundle = path.join(target, 'siunitx-3.6.8.json');
  const staging = bundle + '.' + process.pid;
  await fsp.writeFile(staging, JSON.stringify(runtime));
  await fsp.rename(staging, bundle);
}
async function removeObsoleteBasicAssets() {
  for (const name of ['texlive-basic.data', 'texlive-basic.js']) {
    await fsp.unlink(path.join(target, name)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
async function main() {
  await prepareSiunitx();
  if (await valid(target)) {
    await removeObsoleteBasicAssets();
    console.log('Pinned browser compiler assets are ready.');
    return;
  }
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'texure-busytex-'));
  try {
    const archive = path.join(temp, 'busytex-assets.tar.gz');
    console.log('Downloading pinned BusyTeX release (about 498 MB, once per install)...');
    const response = await fetch(release, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(archive, { flags: 'wx' }));
    if (await hash(archive) !== archiveHash) throw new Error('BusyTeX archive checksum mismatch.');
    const members = Object.keys(files).map((name) => `busytex/${name}`);
    const extraction = spawnSync('tar', ['-xzf', archive, '-C', temp, ...members], { stdio: 'inherit' });
    if (extraction.error || extraction.status !== 0) throw new Error(`BusyTeX extraction failed: ${extraction.error || extraction.status}`);
    const staged = path.join(temp, 'busytex');
    if (!await valid(staged)) throw new Error('Extracted BusyTeX files failed checksum verification.');
    await fsp.mkdir(target, { recursive: true });
    for (const name of Object.keys(files)) await fsp.copyFile(path.join(staged, name), path.join(target, name));
    await removeObsoleteBasicAssets();
    console.log('Browser compiler assets installed.');
  } finally {
    await fsp.rm(temp, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
