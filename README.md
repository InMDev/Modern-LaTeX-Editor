# Texure

Texure is a LaTeX editor with a source view and a rich text view. You can edit in either view, show them side by side, or use the toolbar to insert headings, lists, links, code, and equations. Texure stores imported images in IndexedDB. It opens and saves `.tex` files through the File System Access API when available and offers a download when it cannot save directly.

[Open the GitHub Pages demo](https://inmdev.github.io/Modern-LaTeX-Editor/)

<p align="center">
  <img src="docs/screenshots/demo.png" alt="Texure with LaTeX source and the visual editor side by side" width="800" />
</p>

## Run locally

Use Node.js 22.12 or later. CI runs on Node.js 22. Node.js 20.19 or later also works, but Node.js 20 is no longer supported upstream.

```bash
npm install
npm run dev
```

On first use, `npm run dev` and `npm run build` download and verify the pinned BusyTeX release. Later runs verify and reuse the files in `public/browser-compiler/`. If you run Vite directly, run `npm run prepare:compiler` first.

To preview a production build locally, run:

```bash
npm run build
npm run preview
```

## Adjust page layout

Drag the left or right handle on the visual ruler to change that margin. With a handle focused, use the arrow keys for 0.05-inch steps or Page Up and Page Down for half-inch steps. Open **Page layout** above the ruler to enter any of the four margins in inches or choose line spacing. Changes appear immediately in the visual page and source. Visual Undo restores a whole drag in one step.

Texure reads standard one-sided, one-column `article` and `report` layouts on letter, legal, and A4 paper, literal `geometry` margins, and numeric `\linespread` declarations. PDF export uses those native LaTeX settings. Use Source for templates with custom page geometry, per-page margins, or conditional layout commands.

## Paste a spreadsheet table

Copy a rectangular range from a spreadsheet and paste it into the visual editor. Texure imports the displayed cell text and writes a standard LaTeX `tabular`. Tab and Shift+Tab move between cells. At either edge they return to the document. Rectangular tab-separated text works too. A single column needs spreadsheet HTML to distinguish it from ordinary multiline prose. The imported grid stores literal values, including percent signs, ampersands, and multiline cells.

## Edit TikZ diagrams

Click **Edit TikZ diagram** under a picture to drag nodes and shapes, resize with the circular handle, or add and remove elements. Choose an element with the selector, then use the arrow keys on the canvas to move it or Shift + arrows to resize it. Deleting a named node also removes its connecting edges. **Edit code** selects that picture in the LaTeX source. Each drag is one undo step.

The visual editor accepts literal `tikzpicture` environments with Cartesian coordinates, plain-text nodes, straight lines and named edges, rectangles, circles, ellipses and labeled axis arrows. It also accepts basic drawing colors and line widths. Curves, macros, scoped styles and PGFPlots stay editable in source. Node text metrics in the preview approximate the document font. PDF export typesets the original TikZ with PGF. Accessible HTML embeds supported pictures with text descriptions and includes the source of unsupported pictures.

Run `npm run test:e2e -- tikz.e2e.js` for the zoomed column drag, undo, raw-source selection, keyboard editing, offline HTML and native PDF geometry checks.

## Edit custom LaTeX

When the visual editor encounters a custom command or environment, it shows a source field in place. Click it or tab to it to edit the LaTeX directly. Formatting another paragraph leaves the contents of the field intact, including nested commands, comments, and line breaks. The compiler receives the command itself, so its definition or package must be available in the document.

The editor recognizes ordinary LaTeX control words with braced or optional arguments and named environments. For TeX with custom category codes or macros with unbraced, delimited parameters, use Source view.

## Slash commands

Type `/` at the start of a visual paragraph, then choose Equation, Code block, or Page break. Type to filter, use the arrow keys and Enter to insert, or press Escape to keep the typed text.

## Find, replace and navigate

Open **Find and outline** with the magnifying glass or Ctrl+F (Cmd+F on macOS). Matches appear in the source as you type. Choose **Regular expression** to use JavaScript patterns and capture substitutions such as `$1` in replacements. **Previous** and **Next** select a match. **Replace all** makes one undoable edit.

Select a heading to jump to its source, or use its arrow to collapse the headings below it. **Labels and references** lists individual keys. Right-click a key in the source, or press Shift+F10 at the key, to jump between a label and its references or a citation and a `\bibitem` in the current document.

## Documents and recovery

Click the document name to rename it. Enter confirms the name and Escape cancels. Renaming an opened file changes the name for downloads; it does not rename the original file on your computer. Once renamed, Save downloads a `.tex` copy instead of overwriting the original. PDF downloads use the same name.

Autosave keeps the current source in this browser, separately for each site and app path. It does not synchronize devices or write to your disk file. When you reopen Texure, your latest autosaved document opens automatically with its name and LaTeX source. If there is no saved draft, Texure opens the starter document. Open the clock icon in the top-right corner to compare saved source with the current document and restore a version. History includes the latest autosave and, while editing, periodic checkpoints roughly 30 seconds apart. Up to 20 previous versions are retained, including up to 10 automatic checkpoints; manual versions are kept ahead of automatic checkpoints. Restore first saves the document being replaced. Uncheck **Autosave** in **File → Settings** to stop background drafts. Manual versions remain available.

Browser storage can be cleared, denied, or evicted, so download important work as a backup. The last edit may not survive a sudden close before autosave completes. If two tabs edit the same local workspace, a stale tab warns instead of overwriting a newer draft; download its copy before reloading.

## Work with a project folder

Choose **File → Project mode** to open a separate workspace. **Open folder** imports its files, including subfolders and images. Select a file in the sidebar to edit its source or preview an image. **Search project** finds matching lines across text files and selects the match in its file. Use **Add file** or **Rename or move** with a relative path such as `chapters/intro.tex`. After moving a file, update any LaTeX references to its old path.

Choose **Root TeX file** to set the document that **Preview PDF** builds. BusyTeX resolves `\input`, `\include` and image paths from the root document’s directory and keeps the entire project available during compilation. PNG and JPEG images compile directly. For referenced BMP files the browser prepares PNG data for pdfLaTeX. **Download PDF** saves the preview. Editing a file or changing the root clears the current preview.

The project and its root and active file recover together from this browser’s IndexedDB. **Export project** downloads a ZIP with the relative paths and original asset bytes. Extract it to reopen the folder elsewhere. Project edits affect the imported copy. Your single-document draft and history stay in their own workspace.

## Set text in columns

In Source or Split view, put `\usepackage{multicol}` in the preamble and wrap the paragraphs you want to lay out in columns. To apply the layout to the whole body, place the environment immediately inside `\begin{document}` and `\end{document}`.

```tex
\begin{multicols}{2}
First column text, with \textbf{editable emphasis}.

\columnbreak
Second column text.
\end{multicols}
```

Change `2` to a number from 2 to 20. Text flows down each column before continuing in the next. Use a plain `\columnbreak` for a forced break. The visual editor and standalone HTML balance the text continuously and show one column on screens up to 640 CSS pixels wide. PDF export uses native LaTeX column widths, breaks, and pagination. The editor and PDF exporter can supply the package for this simple environment if the preamble omits it.

Editable tables and inline images stay in the column flow. Wide tables and display equations scroll within the browser column. For full-width material, end the environment, place the material, and start another environment. Native `multicol` restricts ordinary figure and table floats inside columns. Floating environments, `multicols*`, optional environment headings or spacing, priority arguments on `\columnbreak`, and computed counts remain editable as LaTeX source. PDF export uses the authored options. [Overleaf’s multiple columns guide](https://www.overleaf.com/learn/latex/Multiple_columns) · [multicol manual](https://mirrors.ctan.org/macros/latex/required/tools/multicol.pdf)

## Visual footnotes

Select a phrase or place the caret in the visual editor, then choose **Insert → Footnote**. The marker follows the selection. Click the numbered marker, or focus it and press Enter, to edit the note. Moving the paragraph carries the note with it. In ordinary article text, automatic markers follow their document order and a numeric optional argument keeps its explicit number. Notes with LaTeX formatting open as source, and PDF export uses the native LaTeX footnote.

## Scientific quantities with siunitx

Add `\usepackage{siunitx}` to the preamble. The visual editor renders `\SI{5}{\meter}` as 5 m and `\num{42}` as 42. Click a rendered quantity to edit its LaTeX. Text and equations support `\num`, `\SI`, `\qty`, `\si` and `\unit` with decimal or scientific notation, SI prefixes, compound units and powers. For example, `\qty{9.81}{\metre\per\second\squared}` displays 9.81 m s⁻². The saved `.tex` retains the original commands.

The visual preview uses the package defaults. Commands with options, custom units, lists, ranges or uncertainties appear as editable LaTeX. Package options, `\sisetup` and custom unit declarations also switch quantities to source display. Browser PDF export uses the bundled siunitx 3.6.8 package, including its rounding, locale and table formatting. The browser tests cover quantities in text and math, a neighboring edit, saving the source and a PDF with native rounding. Run `npm run test:e2e -- siunitx.e2e.js` to repeat them.

## Manage a bibliography

Open **File → Project bibliography** to manage the project workspace's references. With a project open, place the caret in a TeX file and choose **Bibliography**. Find an entry by key, title or author and choose **Cite** to insert `\cite{key}`. Citations typed in TeX appear in the library with their usage counts. Choose **Add missing entry** to supply a record for an unresolved key.

**Add entry**, **Edit** and **Delete** operate on the selected record. Renaming a citation key in the form also updates its citations across project TeX files. **Import .bib** appends a validated UTF-8 BibTeX or BibLaTeX database to the selected file. **Export .bib** downloads that file. Edit additional fields, macros or comments directly in its project source.

The picker connects the database to the root document and uses `plain` for new BibTeX bibliographies. Existing styles and BibLaTeX resource declarations are preserved. **Preview PDF** runs native BibTeX with pdfLaTeX for BibTeX projects. For documents that use Biber, export the project and compile with Biber locally.

## Export a PDF

Open the File menu and choose Export PDF. By default, BusyTeX runs pdfLaTeX in a browser worker and does not send your LaTeX source to a compiler service. If you saved a different compiler choice, open Settings in the File menu and select In-Browser WASM.

The first export downloads about 227 MiB of compiler files and TeX Live Recommended data. The browser compiler disables shell escape. Project mode passes project files to the compiler and runs BibTeX when the document requests a bibliography. Single-document export compiles the current TeX source. If LaTeX reports a missing package or another error, choose **File → Settings → Show logs**.

The [bundled local compiler helper](scripts/local-compiler.js) listens on all interfaces, accepts requests without authentication, and runs TeX without a sandbox. Do not start it until you restrict access and sandbox it. BusyTeX does not need it.

<p align="center">
  <img src="docs/screenshots/demo2.png" alt="Texure toolbar and visual editor" width="800" />
</p>

## Compiler diagnostics

Choose **File → Settings → Show logs** to compile the document and inspect errors and warnings. **Go to line** opens the matching source, selects the reported column or line, and provides a hint for common errors. Errors in a package, an included file, or a generated preamble line stay visible with their compiler location. Editing the source clears outdated highlights.

## Export accessible HTML

Choose **File → Export accessible HTML** to download a standalone reading copy with heading links, selectable code and native MathML. Spreadsheet cells become table cells, footnote links lead to endnotes with return links, and custom LaTeX stays visible as source. Imported images travel with the file. Remote image URLs become links and unresolved file paths are shown as text, so opening the export makes no network requests.

## Share a document or project

Choose **Share document** in the editor or **Share project** in Project mode. Enter the URL of a sharing service you trust. **Create snapshot** publishes an immutable copy. **Create live room** publishes an editable copy. Send the resulting link to your reviewers and open the same link yourself to co-edit. Joining a room keeps each participant’s private draft separate. Source edits sync across browsers, including after a temporary disconnect. Undo applies to your own edits in the current file. Use **Download project** to save the shared files and assets as a ZIP.

The optional relay runs on Node.js 22.13 or later. To use it with the local Vite editor, start the editor and run this in a second terminal:

```sh
TEXURE_SHARE_ORIGIN=http://localhost:5173 npm run share:serve
```

Enter `http://127.0.0.1:8787` as the sharing service URL. For cross-device access, run the relay behind an HTTPS reverse proxy, set `TEXURE_SHARE_ORIGIN` to the editor’s exact origin, and use the proxy’s HTTPS URL. Set `TEXURE_SHARE_DIR` to a persistent directory (default `~/.texure/share`). `TEXURE_SHARE_PORT` overrides the loopback port. `VITE_SHARE_SERVICE_URL` optionally pre-fills the dialog at build time.

The service stores source and assets in SQLite. Anyone holding a link can read its contents, and a room link also grants edit access. Use a trusted host and restrict access to the service when sharing private documents. The relay accepts up to 512 shares, with an 8 MiB limit per share. Back up the SQLite database using a consistent SQLite backup. GitHub Pages hosts the editor frontend. Sharing across devices requires a running relay reachable by each participant.

## Optional development proxy

To enable the RTeX fallback for Remote Server mode, start the development server with `VITE_ENABLE_RTEX` set in the environment:

```bash
VITE_ENABLE_RTEX=true npm run dev
```

Vite reads `.env.local` for client configuration, but the proxy reads the process environment. GitHub Pages cannot run the proxy. The BusyTeX integration does not use `VITE_USE_WASM_LATEX` or `VITE_WASM_LATEX_MODULE`.

## Test changes

Run the Vitest suite and test PDF export in Chromium:

```bash
npm test
npx playwright install chromium
npm run test:e2e
npm run build:pages
npm run verify:pages
npm run test:pages
```

`npm run test:e2e` starts Vite on `127.0.0.1:4175` and tests the editor and PDF export. Set `TEXURE_VERIFY_PORT` if that port is in use. `npm run test:pages` starts a separate local server and compiles PDFs from the Pages build. The browser tests use fresh browser contexts. They restrict requests to other servers, but they do not replace a network firewall. The Pages tests also verify that bundled KaTeX renders equations without a CDN.

Save any screenshots and traces you want to keep before rerunning the tests. The editor tests replace `test-results/`, and the Pages tests replace `test-results-pages/`.

`npm run test:e2e -- multicols.e2e.js` compares edited sections and automatically balanced whole documents with native PDF coordinates, then opens the standalone HTML offline at desktop and phone widths.

The property tests use a fixed fast-check seed for package inference and preamble cases. The coverage report excludes `src/App.jsx`, `src/main.jsx`, and `scripts/`.

## Deploy to GitHub Pages

Every branch push runs workflow lint, the Vitest suite, all editor browser tests, and the build, artifact checks, and browser tests for Pages. Pull requests to `main` also test the proposed merge. These jobs run in parallel. Four runners split the editor suite, each using two Playwright workers. If one runner fails, the other three finish their tests.

Each editor shard has 40 minutes for Playwright inside a 60-minute job. The Pages browser suite has 30 minutes inside a 45-minute build-and-test job. The separate deployment job publishes the tested artifact only after all checks pass and the commit is still at the tip of `main`. GitHub's 10-minute Pages deployment limit starts at publication. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

Finish setup in the repository settings.

1. In **Settings → Pages**, select **GitHub Actions** as the build source. Enable **Issues** under **Settings → General → Features**.
2. After **Verify Texure** has run once, edit the active `main` ruleset under **Settings → Rules → Rulesets**. Enable **Require status checks to pass**, select **Verify Texure** from GitHub Actions, and keep **Require a pull request before merging** enabled.

A failed test leaves the last deployed site live and preserves the commit for debugging. Once the reporting workflow is on the default branch, a failed or timed-out branch push opens one repository issue per Actions run with the commit, failed steps, and a link to the logs. A failed retry keeps the original issue.

Failed browser jobs upload available screenshots and traces for seven days. To reproduce an editor shard locally, run `npm run test:e2e -- --shard=1/4 --workers=2`, replacing the first number with the shard number from the failed job. For a transient failure, use **Actions → the failed run → Re-run failed jobs**. If the one-day site artifact has expired, choose **Re-run all jobs** to rebuild it.

The build checks the release archive's SHA-256 and copies the compiler files into `dist/`. Git does not track the generated compiler files. Pages serves them as static files, so visitors do not need a local TeX installation or an `/api/` proxy.

To build, verify, and preview under another repository's path, use the same `BASE_PATH` for each command:

```bash
BASE_PATH=/your-repo-name/ npm run build:pages
BASE_PATH=/your-repo-name/ npm run verify:pages
BASE_PATH=/your-repo-name/ npm run preview:pages
```

## Project structure

- `src/App.jsx` coordinates the source and visual editors and keeps document state. The root `App.jsx` re-exports it for compatibility.
- `src/features/compiler/` contains compiler preferences, the settings and log dialogs, and PDF preparation. `src/lib/browserCompiler.js` manages the BusyTeX worker.
- `scripts/compiler/` prepares the BusyTeX files. `scripts/pages/` builds, verifies, and previews the Pages site.
- `tests/e2e/editor/` tests the local app. `tests/e2e/pages/` tests PDF export, LaTeX errors, and recovery in the built site. The other test directories contain Vitest tests and fixtures.

Keep editor selection and source synchronization together until their inputs and callbacks are clear. When changing compiler code, preserve saved preferences, worker job order, and URLs under the Pages base path. Run both browser suites after changing PDF export.

## Contribute

Open a pull request for code changes. When reporting a bug, include the steps to reproduce it, what you expected, what happened, and your browser and operating system.

## License

Texure uses AGPL-3.0. See [LICENSE](LICENSE).

The browser compiler includes TeXlyre BusyTeX 1.4.1 and TeX Live 2026. See the [compiler notices](public/THIRD-PARTY-COMPILER.txt) for component licenses and source links. For compiler build details, see `versions.txt` next to the generated BusyTeX files.
