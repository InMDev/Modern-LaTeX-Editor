const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../..');
const distDir = path.join(repoRoot, 'dist');
const rawBasePath = process.env.BASE_PATH || '/Modern-LaTeX-Editor/';
const basePath = rawBasePath.endsWith('/') ? rawBasePath : `${rawBasePath}/`;

module.exports = { repoRoot, distDir, basePath };
