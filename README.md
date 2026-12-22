# Modern LaTeX Editor (Texure)

A hybrid LaTeX code + rich-text editor with a visual toolbar, live preview, and one-click PDF export.

- Live demo: [https://inmdev.github.io/Modern-LaTeX-Editor/](https://inmdev.github.io/Modern-LaTeX-Editor/)

<p align="center">
  <img src="./assets/demo.png" alt="Modern LaTeX Editor demo" width="800" />
</p>

## Features

- Bidirectional editing: switch between rich-text and LaTeX source (or show both).
- Ribbon toolbar for headings, lists, alignment, links, code, and math input.
- Image import with local caching (IndexedDB).
- Open/save `.tex` using the File System Access API when available (with a download fallback).
- PDF export with compiler logs/diagnostics.

<p align="center">
  <img src="./assets/demo2.png" alt="Modern LaTeX Editor toolbar and preview" width="800" />
</p>

## Getting started

Prereqs: Node.js 20.19+ (or 22.12+).

```bash
npm install
npm run dev
```

PDF export uses the in-browser compiler by default. The first `npm run dev` or `npm run build` prepares the pinned compiler assets from GitHub; later runs reuse and verify them. If you previously selected a different compiler, choose **File → Settings → In-Browser WASM** to switch back.

Build and preview:

```bash
npm run build
npm run preview
```

## Testing

```bash
npm test                       # Vitest unit, component, and property tests
npx playwright install chromium # once per machine
npm run test:e2e               # editor browser journeys, including real PDF export via Vite
npm run build:pages             # prepares the browser compiler and builds Pages
npm run verify:pages
npm run test:pages              # real PDF compilation against the built artifact
```

Browser tests launch their own loopback Vite server on port 4175 and use fresh browser contexts. Set `TEXURE_VERIFY_PORT` to a free port if needed. The editor journeys compile a real PDF from the local Vite app. The harness blocks observed CDN and compiler service requests, but is not a network firewall and does not verify real KaTeX rendering. The separate Pages test compiles real PDFs using the built artifact. Screenshots and traces are saved in `test-results/` and `test-results-pages/`, which are cleared on the next respective run; archive them first.

Property tests use a fixed fast-check seed for reproducibility and exercise bounded package-inference and preamble inputs. The coverage report excludes `src/App.jsx` and the compiler helper, so the overall percentage is not whole-app coverage.

## Configuration

Create `.env.local` from `.env.example`:

```bash
cp .env.example .env.local
```

Environment variables:

- `VITE_ENABLE_RTEX` (default `false`): enables the optional `/api/rtex` Vite development proxy. Static Pages cannot serve this proxy.
- `VITE_USE_WASM_LATEX` and `VITE_WASM_LATEX_MODULE` are no longer used by the app. The included browser compiler does not need these flags. Configuration is fixed at build time; editing `.env.local` cannot change an already-deployed site.

## GitHub Pages deployment

This repo includes scripts that build a Pages-friendly artifact (sets the Vite base path and generates `dist/404.html` for SPA fallback):

```bash
npm run build:pages
npm run verify:pages
```

The bundled local compiler helper is not sandboxed and accepts requests from browser origins without authentication. Do not run it until it is restricted and secured. The Pages browser compiler does not need this helper.

GitHub Pages is static, so `/api/*` compiler proxies are unavailable. The Pages build uses BusyTeX, which runs pdfLaTeX in a browser worker without a local compiler or public compilation service. The first compile downloads approximately 227 MiB of engine and TeX Live Recommended data from the site; allow time and storage. This collection covers common packages, but not every TeX Live package. Missing packages and LaTeX errors appear in the compiler log. Shell escape is disabled, and external tools, arbitrary project files and locally cached editor images are not automatically supplied to the compiler.

`build:pages` downloads a pinned BusyTeX release archive (about 498 MiB) from GitHub, checks its SHA-256, and extracts the needed files to ignored `public/browser-compiler/`. The generated assets are included in `dist/`, not committed to Git. CI performs the same build and real browser compilation before deployment. `npm run dev` and `npm run build` also run this preparation automatically. If you invoke Vite directly instead of using the npm scripts, run `npm run prepare:compiler` first.

The browser compiler is [TeXlyre BusyTeX 1.4.1](https://github.com/TeXlyre/texlyre-busytex/tree/3f85c798a3ded8164bc538eaca5bc978b1d73aa0) (AGPL-3.0-or-later) and TeX Live 2026, with components under their respective licenses. Attribution and source references are in [`public/THIRD-PARTY-COMPILER.txt`](public/THIRD-PARTY-COMPILER.txt), and build information is in the generated asset `versions.txt`. Do not assume all TeX packages are available or that compiling sensitive material is appropriate without reviewing your organization's policies.

Override the default Pages subpath (defaults to `/Modern-LaTeX-Editor/`):

```bash
BASE_PATH=/your-repo-name/ npm run build:pages
```

Local Pages-style preview:

```bash
npm run preview:pages
```

## Contributing

Contributions are welcome! Here is how you can help:

- Features & Improvements: Feel free to check the Issues page to suggest new features or pick up existing tasks.

- Reporting Bugs: Please open an Issue and include:

  - Steps to reproduce the bug.

  - Expected behavior vs. actual behavior.

  - Browser and OS information (helpful for debugging).

Submitting Changes: Please submit a Pull Request (PR) for any code changes.

## License

AGPL-3.0 — see `LICENSE`.
