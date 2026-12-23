# Texure

Texure is a LaTeX editor with a source view and a rich text view. It opens a project workspace: pick a file in the sidebar, then edit it in either view or show them side by side. Use the toolbar to insert headings, lists, links, code, and equations.

To work on one `.tex` file on your disk, choose **Single document** or open `?mode=document`. That editor opens and saves `.tex` files through the File System Access API when available and offers a download when it cannot save directly. It also has version history and accessible HTML export.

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

## Lay out the page

The **Layout** tab holds the page setup and the format of the current paragraph. Each menu lists the usual choices first and ends with a custom option where one makes sense.

- **Margins, Orientation and Size** change the whole document. **Custom margins…** and **More paper sizes…** open Page setup, where you can type any size. Numbers are inches; add `cm`, `mm` or `pt` to use another unit.
- **Columns** changes the section that holds the caret, or the selected paragraphs. In a document without column sections, One and Two change the whole document.
- **Breaks** adds a page break, a column break, or `\clearpage`.
- **Indent, Spacing and First line** change the selected paragraphs. An empty field shows Auto, which leaves the value to LaTeX. **Paragraph options…** shows them together.
- **Line spacing** applies to the whole document.

The rulers show the same values. Drag a margin edge or a paragraph marker, or focus it and use the arrow keys for 0.05-inch steps and Page Up or Page Down for half-inch steps. Hold Alt for 0.01-inch steps. Double-click a ruler to open Page setup. The **View** tab hides the rulers. Undo takes back a whole drag in one step.

In a project, page setup is written to the root file even when a chapter is open. Paragraph formatting stays in the chapter.

When the visual pane is narrower than the paper, the page shrinks to fit but indents keep their real size, so they sit further in than the ruler shows. The PDF uses the exact values.

Texure reads one-sided `article` and `report` layouts, literal `geometry` options, and numeric `\linespread` declarations. When a document sets its layout with other LaTeX, the page setup menus are off and the layout stays as you wrote it. Edit it in Source.

## Paste a spreadsheet table

Copy a rectangular range from a spreadsheet and paste it into the visual editor. Texure imports the displayed cell text and writes a standard LaTeX `tabular`. Tab and Shift+Tab move between cells. At either edge they return to the document. Rectangular tab-separated text works too. A single column needs spreadsheet HTML to distinguish it from ordinary multiline prose. The imported grid stores literal values, including percent signs, ampersands, and multiline cells.

## Edit TikZ diagrams

Click **Edit TikZ diagram** under a picture to drag nodes and shapes, resize with the circular handle, or add and remove elements. Choose an element with the selector, then use the arrow keys on the canvas to move it or Shift + arrows to resize it. Deleting a named node also removes its connecting edges. **Edit code** selects that picture in the LaTeX source. Each drag is one undo step.

The visual editor accepts literal `tikzpicture` environments with Cartesian coordinates, plain-text nodes, straight lines and named edges, rectangles, circles, ellipses and labeled axis arrows. It also accepts basic drawing colors and line widths. Curves, macros, scoped styles and PGFPlots stay editable in source. Node text metrics in the preview approximate the document font. PDF export typesets the original TikZ with PGF. Accessible HTML embeds supported pictures with text descriptions and includes the source of unsupported pictures.

Run `npm run test:e2e -- tikz.e2e.js` for the zoomed column drag, undo, raw-source selection, keyboard editing, offline HTML and native PDF geometry checks.

## Edit custom LaTeX

When the visual editor encounters a custom command or environment, it shows a source field in place. Click it or tab to it to edit the LaTeX directly. Formatting another paragraph leaves the contents of the field intact, including nested commands, comments, and line breaks. The compiler receives the command itself, so its definition or package must be available in the document.

Comments appear as gray fields and keep their place. Image options that the image controls cannot set, such as `width=0.5\textwidth` or `trim`, stay as written until you resize or rotate the image.

## Images from other servers

Loading an image tells its server that someone has the document open. An image whose address is on another server therefore appears as a button that names the server, such as **Load image from tracker.example**. Nothing is requested until you click it or press Enter on it. This also holds for text that you paste or drop on the page. Loading an image does not change the LaTeX.

Texure remembers each address you load until you close or reload the page. An address that you type under **Insert → Image** loads at once. Images in the project, imported images and `data:` images always show.

The editor recognizes ordinary LaTeX control words with braced or optional arguments and named environments. For TeX with custom category codes or macros with unbraced, delimited parameters, use Source view.

## Slash commands

Type `/` at the start of a visual paragraph, then choose Equation, Code block, or Page break. Type to filter, use the arrow keys and Enter to insert, or press Escape to keep the typed text.

## Find, replace and navigate

Open **Find and outline** with the magnifying glass or Ctrl+F (Cmd+F on macOS). Matches appear in the source as you type. Choose **Regular expression** to use JavaScript patterns and capture substitutions such as `$1` in replacements. **Previous** and **Next** select a match. **Replace all** makes one undoable edit.

Select a heading to jump to its source, or use its arrow to collapse the headings below it. **Labels and references** lists individual keys. Right-click a key in the source, or press Shift+F10 at the key, to jump between a label and its references or a citation and a `\bibitem` in the current document.

## Documents and recovery

This section describes the **Single document** editor.

Click the document name to rename it. Enter confirms the name and Escape cancels. Renaming an opened file changes the name for downloads; it does not rename the original file on your computer. Once renamed, Save downloads a `.tex` copy instead of overwriting the original. PDF downloads use the same name.

Autosave keeps the current source in this browser, separately for each site and app path. It does not synchronize devices or write to your disk file. When you reopen Texure, your latest autosaved document opens automatically with its name and LaTeX source. If there is no saved draft, Texure opens the starter document. Open the clock icon in the top-right corner to compare saved source with the current document and restore a version. History includes the latest autosave and, while editing, periodic checkpoints roughly 30 seconds apart. Up to 20 previous versions are retained, including up to 10 automatic checkpoints; manual versions are kept ahead of automatic checkpoints. Restore first saves the document being replaced. Uncheck **Autosave** in **File → Settings** to stop background drafts. Manual versions remain available.

Browser storage can be cleared, denied, or evicted, so download important work as a backup. The last edit may not survive a sudden close before autosave completes. If two tabs edit the same local workspace, a stale tab warns instead of overwriting a newer draft; download its copy before reloading.

## Work with a project folder

Texure opens in the project workspace. The first time, it contains a copy of the document autosaved in the single-document editor, or a sample if there is none. The original document stays in that editor. Select a file in the sidebar to edit it or preview an image. `.tex` files open in the source and visual editors, and other text files open as source. The button at the left of the header hides the sidebar. **Search project** finds matching lines across text files and selects the match in its file.

The **File** menu has the commands for the whole project: **New file**, **Import files**, **Open folder**, **Export PDF**, **Export project**, **Bibliography** and **Single document**. Click the project name to change it.

Manage files in the sidebar:

- **Create:** choose **New file** and type a name. `intro` becomes `intro.tex`, and `chapters/intro` also makes the folder. Point at a folder to create a file inside it.
- **Import:** drop files or folders from your computer anywhere in the window, or on a folder in the sidebar to put them there. A folder dropped on the untouched sample opens as the project. Texure asks before it replaces a file, and Undo in that file brings the old text back. Images dropped on the visual page are inserted there.
- **Rename and delete:** point at a file or folder and use the pencil or the bin. With the keyboard, press F2 or Delete on it. Deleting a file cannot be undone.
- **Move:** drag it to another folder, or rename it to a path. A path that starts with `/` counts from the top of the project.

After renaming or moving a file, update any LaTeX references to its old path.

Each file has its own undo history, shared by the source view, the visual view, the ruler and the **Layout** tab. It stays while you work in other files and until you close or reload the page. Undo takes back the last thing you did in the open file and keeps what other files changed in it. For example, margins that you set from a chapter are undone in that chapter.

A chapter edited in the visual editor stays a fragment that `\input` can load. If the edit needs a package that the project does not load yet, Texure adds it to the root TeX file. Images inserted in the visual editor are saved in an `images` folder beside the root file.

Choose **Root TeX file** to set the document that **Preview PDF** builds. BusyTeX resolves `\input`, `\include` and image paths from the root document’s directory and keeps the entire project available during compilation. PNG and JPEG images compile directly. The browser turns WebP, GIF, BMP and SVG images into PNG data for pdfLaTeX. **Download PDF** saves the preview. In Split view the PDF takes the place of the visual editor until you close it. Editing a file or changing the root clears the current preview.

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

In the project workspace, place the caret in a TeX file and choose **File → Bibliography**. Find an entry by key, title or author and choose **Cite** to insert `\cite{key}`. Citations typed in TeX appear in the library with their usage counts. Choose **Add missing entry** to supply a record for an unresolved key.

**Add entry**, **Edit** and **Delete** operate on the selected record. Renaming a citation key in the form also updates its citations across project TeX files. **Import .bib** appends a validated UTF-8 BibTeX or BibLaTeX database to the selected file. **Export .bib** downloads that file. Edit additional fields, macros or comments directly in its project source.

The picker connects the database to the root document and uses `plain` for new BibTeX bibliographies. Existing styles and BibLaTeX resource declarations are preserved. **Preview PDF** runs native BibTeX with pdfLaTeX for BibTeX projects. For documents that use Biber, export the project and compile with Biber locally.

## Export a PDF

In the project workspace, choose **Preview PDF**, then **Download PDF**. In either editor, **File → Export PDF** compiles and downloads in one step. BusyTeX runs pdfLaTeX in a browser worker and does not send your LaTeX source to a compiler service.

The first export downloads about 227 MiB of compiler files and TeX Live Recommended data. The browser compiler disables shell escape. Project mode passes project files to the compiler and runs BibTeX when the document requests a bibliography. Single-document export compiles the current TeX source. If LaTeX reports a missing package or another error, the project workspace shows the compiler log beside the editor. In the single-document editor, choose **File → Settings → Show logs**.

A project reaches LaTeX as you wrote it, with a few additions for the build only. A package such as `tikz`, `multicol` or `listings` loads when a file uses it and nothing else loads it. Text without `\documentclass` gets an `article` document around it. `minted` needs a program that a browser cannot run, so Texure supplies a replacement that prints the code without colors. A `minted.sty` beside your root file takes its place.

<p align="center">
  <img src="docs/screenshots/demo2.png" alt="Texure toolbar and visual editor" width="800" />
</p>

## Compiler diagnostics

In the single-document editor, choose **File → Settings → Show logs** to compile the document and inspect errors and warnings. **Go to line** opens the matching source, selects the reported column or line, and provides a hint for common errors. Errors in a package, an included file, or a generated preamble line stay visible with their compiler location. Editing the source clears outdated highlights.

## Export accessible HTML

In the single-document editor, choose **File → Export accessible HTML** to download a standalone reading copy with heading links, selectable code and native MathML. Spreadsheet cells become table cells, footnote links lead to endnotes with return links, and custom LaTeX stays visible as source. Imported images travel with the file. Remote image URLs become links and unresolved file paths are shown as text, so opening the export makes no network requests.

## Network access

Opening, editing and exporting use only files from the site that serves Texure, including the fonts. A content security policy in the page makes the browser block other connections and injected scripts, in the dev server too. Images are the exception: the policy lets them load from any web address, because it cannot wait for a click. The policy does not cover the compiler worker, because a worker takes its policy from response headers and GitHub Pages cannot set them. `scripts/csp.js` writes the policy, and a build with sharing on also allows HTTPS services and HTTP on `localhost` and `127.0.0.1`.

## Share a document or project

Sharing is turned off by default, including on GitHub Pages. The editor then has no share buttons, and a share link shows a notice without contacting its service. To turn sharing on, set `VITE_ENABLE_SHARING=true` in `.env.local` or in the environment, then restart Vite or build again.

With sharing on, choose **Share project** in the project workspace or **Share document** in the single-document editor. Enter the URL of a sharing service you trust. **Create snapshot** publishes an immutable copy. **Create live room** publishes an editable copy. Send the resulting link to your reviewers and open the same link yourself to co-edit. Joining a room keeps each participant’s private draft separate. Source edits sync across browsers, including after a temporary disconnect. Undo applies to your own edits in the current file. Use **Download project** to save the shared files and assets as a ZIP.

The optional relay runs on Node.js 22.13 or later. To use it with the local Vite editor, start the editor and run this in a second terminal:

```sh
TEXURE_SHARE_ORIGIN=http://localhost:5173 npm run share:serve
```

Enter `http://127.0.0.1:8787` as the sharing service URL. For cross-device access, run the relay behind an HTTPS reverse proxy, set `TEXURE_SHARE_ORIGIN` to the editor’s exact origin, and use the proxy’s HTTPS URL. Set `TEXURE_SHARE_DIR` to a persistent directory (default `~/.texure/share`). `TEXURE_SHARE_PORT` overrides the loopback port. `VITE_SHARE_SERVICE_URL` optionally pre-fills the dialog at build time.

The service stores source and assets in SQLite. Anyone holding a link can read its contents, and a room link also grants edit access. Use a trusted host and restrict access to the service when sharing private documents. The relay accepts up to 512 shares, with an 8 MiB limit per share. Back up the SQLite database using a consistent SQLite backup. GitHub Pages hosts the editor frontend. Sharing across devices requires a running relay reachable by each participant.

## Optional remote compiler

The remote compiler is turned off by default. It sends the whole document to latexonline.cc in a URL. To turn it on, start the development server with `VITE_ENABLE_REMOTE_COMPILER` set in the environment, then choose **File → Settings → Remote Server** in the single-document editor:

```bash
VITE_ENABLE_REMOTE_COMPILER=true npm run dev
```

Add `VITE_ENABLE_RTEX=true` to try rtex.probably.rocks when latexonline.cc fails. It has no effect on its own.

You can also set these variables in `.env.local`. Only the development server can forward documents, so leave them off when you build a site to host. The Pages build has no proxy and never offers the remote compiler. The BusyTeX integration does not use `VITE_USE_WASM_LATEX` or `VITE_WASM_LATEX_MODULE`.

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

`npm run test:e2e` starts Vite on `127.0.0.1:4175` and tests the editor and PDF export. Set `TEXURE_VERIFY_PORT` if that port is in use. `npm run test:pages` starts a separate local server and compiles PDFs from the Pages build. The browser tests use fresh browser contexts. They restrict requests to other servers, but they do not replace a network firewall. The Pages tests also verify that bundled KaTeX renders equations without a CDN. `policy.e2e.js` runs in both suites and checks that the page contacts no other server and that its policy blocks a connection and an injected script.

Save any screenshots and traces you want to keep before rerunning the tests. The editor tests replace `test-results/`, and the Pages tests replace `test-results-pages/`.

`npm run test:e2e -- multicols.e2e.js` compares edited sections and automatically balanced whole documents with native PDF coordinates, then opens the standalone HTML offline at desktop and phone widths.

The sharing tests run against a second development server that has sharing on, on the port 100 above the first one.

The property tests and the `*-fuzz` browser tests use fixed seeds, so every run is the same. Set `TEXURE_FUZZ_SEED` to try another one. The coverage report excludes `src/App.jsx`, `src/main.jsx`, and `scripts/`.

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
- `src/features/projects/` contains the default project workspace: its sidebar, storage, and the edits that the visual editor makes to project files.
- `src/features/compiler/` contains compiler preferences, the settings and log dialogs, and PDF preparation. `src/lib/browserCompiler.js` manages the BusyTeX worker.
- `scripts/compiler/` prepares the BusyTeX files. `scripts/pages/` builds, verifies, and previews the Pages site.
- `tests/e2e/editor/` tests the local app. `tests/e2e/pages/` tests PDF export, LaTeX errors, and recovery in the built site. The other test directories contain Vitest tests and fixtures.

Keep editor selection and source synchronization together until their inputs and callbacks are clear. When changing compiler code, preserve saved preferences, worker job order, and URLs under the Pages base path. Run both browser suites after changing PDF export.

## Contribute

Open a pull request for code changes. When reporting a bug, include the steps to reproduce it, what you expected, what happened, and your browser and operating system.

## License

Texure uses AGPL-3.0. See [LICENSE](LICENSE).

The browser compiler includes TeXlyre BusyTeX 1.4.1 and TeX Live 2026. See the [compiler notices](public/THIRD-PARTY-COMPILER.txt) for component licenses and source links. For compiler build details, see `versions.txt` next to the generated BusyTeX files.

The editor includes Source Serif Pro and Source Code Pro under the [SIL Open Font License](public/SOURCE-FONTS-LICENSE.txt).
