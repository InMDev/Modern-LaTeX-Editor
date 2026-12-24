import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal, flushSync } from 'react-dom';
import katex from 'katex';
import { siunitxPreviewMode, siunitxMathTex } from './lib/siunitx';
import { DEFAULT_LATEX } from './constants/math';
import { formatInlineSelection } from './lib/formatInlineSelection';
import { spreadsheetRows, spreadsheetHtml } from './lib/spreadsheet';
import { slashCommandRange, matchSlashCommands } from './lib/slashCommands';
import { visualShortcut } from './lib/visualShortcuts';
import { absorb, amend, createHistory, joinRootChanges, placeOfChange, record, recordTyping, replay, travel } from './features/source/fileHistory';
import { useHistoryKeys } from './features/source/useHistoryKeys';
import { formatBlocks, rangeSelectsBlockContent } from './lib/formatList';
import { codeBlockToDelete, moveAcrossCodeBlock } from './lib/codeBlockEditing';
import { ENABLE_REMOTE_COMPILER, ENABLE_SHARING, ENABLE_VISUAL_TOPBAR, FEATURE_FLAGS } from './constants/flags';
import {
  Code, Download, Image as ImageIcon, X, FileUp, Save, ImagePlus, FileCode2, FolderOpen, BookMarked, RotateCw, Settings, History, Search
} from 'lucide-react';
import TikzDialog from './features/tikz/TikzDialog';
import FootnoteDialog from './features/documents/FootnoteDialog';
import RibbonToolbar from './features/Toolbar/RibbonToolbar';
import WorkspaceHeader, { headerIcon } from './features/Toolbar/WorkspaceHeader';
import { LayoutTab } from './features/layout/LayoutTab';
import { PageRuler, VerticalRuler, pageStyle } from './features/layout/PageRuler';
import { PageSetupDialog } from './features/layout/PageSetupDialog';
import { ParagraphDialog } from './features/layout/ParagraphDialog';
import { changesPageLayout, pageLayoutEdit, readPageLayout, samePageLayout } from './features/layout/pageLayout';
import { readParagraphFormat, writeParagraphFormat } from './lib/paragraphFormat';
import LatexSourceEditor from './features/source/LatexSourceEditor';
import {
  escapeLatex,
  unescapeLatex,
  fetchWithTimeout,
  readJSONSafe,
  splitLatexDocument,
  replaceDocumentBody,
  latexToBlocks,
  latexToHtml,
  tikzImage,
  buildCodeBlockHtml,
  buildFootnoteHtml,
  numberFootnotes,
  readFootnote,
  htmlToLatex,
  summarizeLatexLog,
  compileWithWasmLatex,
} from './lib/latex';
import { accessibleHtml } from './lib/accessibleHtml';
import { compileLatexInBrowser } from './lib/browserCompiler';
import { REMOTE_IMAGE, allowImage, restoreStoredImages, sanitizeEditorHtml, maybeSanitizeEditorHtml, storedImage } from './lib/sanitize';
import { drawPage } from './lib/pageDraw';
import { putImageFile, getImageRecord } from './lib/idb';
import { inferRequiredPackages, ensureUsePackagesInPreamble, ensureListingPreamble } from './lib/preamble';
import { pickTexFile, writeFileText, isOpenFilePickerSupported } from './lib/fsAccess';
import { useCompilerPreferences } from './features/compiler/useCompilerPreferences';
import CompilerSettingsDialog from './features/compiler/CompilerSettingsDialog';
import { compilerDiagnostics } from './features/compiler/diagnostics';
import CompilerLogDialog from './features/compiler/CompilerLogDialog';
import { normalizeLatexForPdf } from './features/compiler/pdfDocument';

import { DEFAULT_NAME, documentName, downloadName } from './features/documents/workspace';
import { useDocumentWorkspace } from './features/documents/useDocumentWorkspace';
import { loadWorkspace } from './features/documents/workspaceStore';
import ShareButton from './features/sharing/ShareButton';
import { DocumentTitle, HistoryDialog } from './features/documents/DocumentControls';

// --- ENV FLAGS ---
// Enable when the env var is the string 'true'.
const ENABLE_RTEX = import.meta.env.VITE_ENABLE_RTEX === 'true';
const base64ToPdfBlob = (b64) => {
  const byteChars = atob(b64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  return new Blob([bytes], { type: 'application/pdf' });
};

const describeBrowserProgress = (p) => {
  if (p?.phase === 'download') return `Downloading compiler… ${p.percent ?? 0}%`;
  if (p?.phase === 'compiling') return 'Compiling…';
  return 'Loading compiler…';
};
const ENABLE_PDF_VIEW = false;
const SHOW_STATUS_BUTTON = false;
const DRAG_TYPE = 'application/x-texure-visual';
// A page is never without a line, because the caret needs one: with columns and nothing in them, Firefox draws it at the
// top edge of the paper.
const EMPTY_PAGE = '<p><br></p>';
const LITERAL_TEXT_FIELDS = '.texure-codeblock textarea, .texure-table textarea';

export default function LiveLatexEditor() {
  const [initialWorkspace, setInitialWorkspace] = useState(undefined);
  useEffect(() => {
    let mounted = true;
    loadWorkspace().catch(() => null).then((workspace) => {
      if (mounted) setInitialWorkspace(workspace);
    });
    return () => { mounted = false; };
  }, []);

  if (initialWorkspace === undefined) {
    return <p role="status" className="p-4 text-sm text-slate-600">Opening document…</p>;
  }
  return <DocumentEditor initialWorkspace={initialWorkspace} />;
}

function DocumentEditor({ initialWorkspace }) {
  const draft = initialWorkspace?.draft?.doc;
  const [latexCode, setLatexCode] = useState(draft?.source ?? DEFAULT_LATEX);
  const [docName, setDocName] = useState(draft?.name ?? DEFAULT_NAME);
  const [view, setView] = useState('both');
  const [selectionRequest, setSelectionRequest] = useState(null);
  const documents = useDocumentWorkspace({ name: docName, source: latexCode }, initialWorkspace);
  return <Editor latexCode={latexCode} setLatexCode={setLatexCode} docName={docName} setDocName={setDocName} documents={documents}
    activeTab={view} setActiveTab={setView} selectionRequest={selectionRequest} setSelectionRequest={setSelectionRequest} />;
}

// The source and visual panes. The host owns the text: a single document passes `documents` for its name, history and
// autosave, and a project passes `projectFile` for the file picked in its sidebar.
export function Editor({ latexCode, setLatexCode, docName, setDocName, documents, projectFile,
  activeTab, setActiveTab, selectionRequest, setSelectionRequest, sourceRef }) {
  // A chapter has no preamble. Its page is set up in the project's root file.
  const pageRoot = projectFile?.root && !splitLatexDocument(latexCode).preamble ? projectFile.root : null;
  const pageSource = pageRoot?.content ?? latexCode;
  const chapterSetsPage = Boolean(pageRoot) && changesPageLayout(latexCode);
  const pageLayout = useMemo(() => chapterSetsPage ? null : readPageLayout(pageSource), [chapterSetsPage, pageSource]);
  const [paragraph, setParagraph] = useState(null);
  const [sectionColumns, setSectionColumns] = useState(null);
  const [layoutDialog, setLayoutDialog] = useState(null); // page | paragraph
  const [showRuler, setShowRuler] = useState(() => {
    try { return localStorage.getItem('texure.ruler') !== 'false'; } catch { return true; }
  });
  const [pageDraws, setPageDraws] = useState(0);
  const [sourceToolsOpen, setSourceToolsOpen] = useState(false);
  const sourceToolsTrigger = useRef(null);
  function showSource() {
    setActiveTab(current => current === 'both' ? current : 'latex');
  }
  function navigateToSource({ start, end = start }) {
    showSource();
    setSelectionRequest({ start, end });
  }
  function closeSourceTools() {
    setSourceToolsOpen(false);
    sourceToolsTrigger.current?.focus();
  }
  const [splitPreviewMode, setSplitPreviewMode] = useState('visual'); // visual | pdf
  const [splitPct, setSplitPct] = useState(() => {
    try {
      const raw = localStorage.getItem('texure.splitPct');
      const n = raw != null ? Number(raw) : NaN;
      return Number.isFinite(n) ? Math.max(15, Math.min(85, n)) : 50;
    } catch {
      return 50;
    }
  });
  const sourcePaneRef = useRef(null);
  const visualEditorRef = useRef(null);
  const visualScrollRef = useRef(null);
  // The visual page and the source that it shows, whichever of the two was written from the other.
  const lastVisualSync = useRef({ root: null, latex: null });
  const drawing = useRef(null);
  const texureImageUrlCache = useRef(new Map());
  const savedSelectionRef = useRef(null);
  const inlineCodeArmedRef = useRef(false);
  const mathControlWordEndRef = useRef(null);
  // One history for both panes. A project keeps it while another file is open.
  const historyRef = useRef(null);
  historyRef.current ??= projectFile?.history ?? createHistory(latexCode);
  const runHistoryRef = useRef(() => false);
  const [historyEnds, setHistoryEnds] = useState({ undo: false, redo: false });
  const [isInlineCodeActive, setIsInlineCodeActive] = useState(false);
  const [selectionMarks, setSelectionMarks] = useState({});
  const [selectionFont, setSelectionFont] = useState(null);
  const [isMathActive, setIsMathActive] = useState(false);
  const [activeMathInput, setActiveMathInput] = useState(null);
  const [slashMenu, setSlashMenu] = useState(null);
  const [visualZoom, setVisualZoom] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [logLoading, setLogLoading] = useState(false);
  const [logText, setLogText] = useState('');
  const [logSource, setLogSource] = useState(null);

  const [compileStatus, setCompileStatus] = useState('idle'); // idle | checking | success | error
  const [compileSummary, setCompileSummary] = useState('');
  const [activeFileHandle, setActiveFileHandle] = useState(null);
  const [activeFilePath, setActiveFilePath] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [documentBusy, setDocumentBusy] = useState(false);
  const documentAction = useRef(false);
  const [saving, setSaving] = useState(false);
  const [imageImportOpen, setImageImportOpen] = useState(false);
  const [imageImportUrl, setImageImportUrl] = useState('');
  const [imageImportBusy, setImageImportBusy] = useState(false);
  const [diagram, setDiagram] = useState(null);
  const [footnote, setFootnote] = useState(null);
  const [selectedImageKey, setSelectedImageKey] = useState('');
  const selectedImageElRef = useRef(null);
  const pendingImageDragCleanupRef = useRef(null);
  const visualDrag = useRef(null);
  const [imageOverlayTick, setImageOverlayTick] = useState(0);
  const [imageOverlayRect, setImageOverlayRect] = useState(null);
  const lintTimer = useRef(null);
  const lintReqId = useRef(0);
  const { compilerMode: preferredCompiler, selectCompilerMode } = useCompilerPreferences();
  // Projects only build in the browser, so a chapter is never sent to a compiler service saved in the preferences.
  // Without the remote compiler this is a constant, so the build drops the code that contacts one.
  const compilerMode = !ENABLE_REMOTE_COMPILER || projectFile ? 'wasm' : preferredCompiler;
  const diagnosticItems = React.useMemo(() =>
    logSource?.original === latexCode && logSource.mode === compilerMode
      ? compilerDiagnostics(logText, latexCode, logSource.compiled) : [],
  [logText, latexCode, logSource, compilerMode]);

  const lastBrowserCompileRef = useRef(null);
  const latexCodeRef = useRef(latexCode);
  latexCodeRef.current = latexCode;
  const compilerModeRef = useRef(compilerMode);
  compilerModeRef.current = compilerMode;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fileMenuTrigger = useRef(null);

  const splitContainerRef = useRef(null);
  const splitDraggingRef = useRef(false);
  const splitLastRectRef = useRef(null);

  const [pdfAutoRefresh, setPdfAutoRefresh] = useState(true);
  const [pdfStatus, setPdfStatus] = useState('idle'); // idle | compiling | success | error
  const [pdfError, setPdfError] = useState('');
  const [pdfUrl, setPdfUrl] = useState('');
  const pdfLastCodeRef = useRef('');
  const pdfReqIdRef = useRef(0);
  const pdfDebounceRef = useRef(null);

  const showPage = (root, source) => {
    if (!root) return;
    const blocks = latexToBlocks(source);
    drawing.current = drawPage(root, blocks.some(html => html.trim()) ? blocks : [EMPTY_PAGE], drawing.current, numberFootnotes);
    if (drawing.current.changed) setPageDraws(draws => draws + 1);
  };

  const applyDocument = (doc) => {
    setSelectionRequest(null);
    savedSelectionRef.current = null;
    setRenaming(false);
    setLatexCode(doc.source);
    latexCodeRef.current = doc.source;
    setDocName(doc.name);
    setActiveFileHandle(null);
    setActiveFilePath('');
    showPage(visualEditorRef.current, doc.source);
    Object.assign(historyRef.current, createHistory(doc.source));
    settleHistory(visualEditorRef.current, doc.source);
    clearImageSelection();
  };

  const runDocumentAction = async (action) => {
    if (documentAction.current) return;
    documentAction.current = true;
    setDocumentBusy(true);
    try { return await action(); } finally {
      documentAction.current = false;
      setDocumentBusy(false);
    }
  };

  const downloadDocument = (doc, extension = 'tex', mime = 'text/plain') => {
    const blob = new Blob([doc.source], { type: mime + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadName(doc.name, extension);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    if (ENABLE_PDF_VIEW) return;
    if (activeTab === 'pdf') setActiveTab('both');
    if (splitPreviewMode === 'pdf') setSplitPreviewMode('visual');
  }, [activeTab, splitPreviewMode]);

  const focusMathInput = (el) => {
    if (!el) return;
    try {
      el.focus();
      const len = (el.value || '').length;
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(len, len);
      else if (typeof el.selectionStart === 'number') el.selectionStart = el.selectionEnd = len;
    } catch { /* ignore */ }
  };

  useEffect(() => {
    return () => {
      try {
        for (const url of texureImageUrlCache.current.values()) {
          try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        }
        texureImageUrlCache.current.clear();
      } catch { /* ignore */ }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pdfDebounceRef.current) {
        try { clearTimeout(pdfDebounceRef.current); } catch { /* ignore */ }
      }
      if (pdfUrl) {
        try { URL.revokeObjectURL(pdfUrl); } catch { /* ignore */ }
      }
    };
  }, [pdfUrl]);

  const isVisualSurfaceVisible =
    activeTab === 'visual' || (activeTab === 'both' && splitPreviewMode === 'visual');

  useEffect(() => {
    if (!isVisualSurfaceVisible) clearImageSelection();
  }, [isVisualSurfaceVisible]);

  // Sync: LaTeX -> Visual
  useEffect(() => {
    const root = visualEditorRef.current;
    const previous = lastVisualSync.current;
    // Preserve the live DOM, selection and native undo history while the same
    // visual surface remains mounted and its source has not changed externally.
    if (root && root === previous.root && root === historyRef.current.root && previous.latex === latexCode) return;
    lastVisualSync.current = { root, latex: latexCode };
    showPage(root, latexCode);
    settleHistory(root, latexCode);
    syncVisualFormatting();
  }, [latexCode, activeTab, splitPreviewMode]);

  // The page goes away with the editor, but the history stays with the file.
  useEffect(() => () => { Object.assign(historyRef.current, { root: null, group: null }); }, []);

  useEffect(() => {
    const isNativeHistoryField = (el) => {
      const tag = String(el?.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'select' || (tag === 'textarea' && !el.matches(LITERAL_TEXT_FIELDS));
    };
    const onBeforeInput = (ev) => {
      const root = visualEditorRef.current;
      if (ev.inputType === 'deleteContentBackward' || ev.inputType === 'deleteContentForward') {
        // Virtual keyboards can send beforeinput without a keydown.
        if (ev.cancelable && !ev.isComposing && root?.contains(ev.target)) {
          deleteCodeBlockAtSelection(ev, ev.inputType === 'deleteContentBackward');
        }
        return;
      }
      if (ev.inputType !== 'historyUndo' && ev.inputType !== 'historyRedo') return;
      const active = document.activeElement;
      const target = ev.target;
      if (root && root.contains(active) && !isNativeHistoryField(active)) {
        ev.preventDefault();
        runHistoryRef.current(ev.inputType === 'historyUndo' ? 'undo' : 'redo', 'visual');
        return;
      }
      // Chrome keeps one undo stack per document, so the next step may belong
      // to a different editor than the focused one.
      if (!active || !(active === target || active.contains?.(target))) ev.preventDefault();
    };
    let paragraphSync = 0;
    const onSelectionChange = () => {
      const root = visualEditorRef.current;
      // The ribbon and ruler follow the caret however it moves, once per frame.
      cancelAnimationFrame(paragraphSync);
      paragraphSync = requestAnimationFrame(syncParagraph);
      const h = historyRef.current;
      if (!root || h.root !== root || h.restoring) return;
      const selection = captureVisualSelection(root);
      if (!selection) return;
      // Typing ends when the caret moves. A drag or a visit to a field ends by itself.
      if (h.group?.kind && h.group.pane !== 'source' && !sameVisualSelection(selection, h.group.after)) h.group = null;
      h.now.selection = selection;
    };
    const onCompositionEnd = (ev) => {
      const root = visualEditorRef.current;
      if (root && root.contains(ev.target)) recordVisualChange(root, 'compositionend');
    };
    document.addEventListener('beforeinput', onBeforeInput, true);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('compositionend', onCompositionEnd, true);
    return () => {
      cancelAnimationFrame(paragraphSync);
      document.removeEventListener('beforeinput', onBeforeInput, true);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('compositionend', onCompositionEnd, true);
    };
  }, []);

  const OPEN_MATH_EDITOR = '.math-inline input, .math-inline textarea, .math-block textarea';

  const nodePath = (root, node) => {
    const path = [];
    for (let n = node; n !== root; n = n.parentNode) {
      if (!n || !n.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
    }
    return path;
  };

  const nodeAtPath = (root, path) => {
    let node = root;
    for (const index of path || []) {
      node = node?.childNodes?.[index];
      if (!node) return null;
    }
    return node;
  };

  const captureVisualSelection = (root) => {
    try {
      const active = document.activeElement;
      if (root.contains(active) && active.matches('.texure-codeblock')) return { block: nodePath(root, active) };
      if (active && active.tagName === 'TEXTAREA' && root.contains(active)) {
        const field = Array.from(root.querySelectorAll(LITERAL_TEXT_FIELDS)).indexOf(active);
        if (field >= 0) return { field, start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection };
      }
      const sel = window.getSelection?.();
      if (!sel || !sel.rangeCount) return null;
      const range = sel.getRangeAt(0);
      const start = nodePath(root, range.startContainer);
      const end = nodePath(root, range.endContainer);
      if (!start || !end) return null;
      const backward = !range.collapsed && (sel.anchorNode !== range.startContainer || sel.anchorOffset !== range.startOffset);
      return { start, startOffset: range.startOffset, end, endOffset: range.endOffset, backward };
    } catch {
      return null;
    }
  };

  const sameVisualSelection = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const restoreVisualSelection = (root, selection) => {
    try {
      if (selection?.block) {
        const block = nodeAtPath(root, selection.block);
        if (block?.matches?.('.texure-codeblock')) {
          block.focus();
          return;
        }
      }
      if (selection && typeof selection.field === 'number') {
        const textarea = root.querySelectorAll(LITERAL_TEXT_FIELDS)[selection.field];
        if (textarea) {
          textarea.focus();
          textarea.setSelectionRange(selection.start, selection.end, selection.direction);
          return;
        }
      }
      root.focus();
      const sel = window.getSelection?.();
      if (!sel) return;
      const maxOffset = (node) => (node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length);
      const start = selection && nodeAtPath(root, selection.start);
      const end = selection && nodeAtPath(root, selection.end);
      const range = document.createRange();
      if (start && end) {
        range.setStart(start, Math.min(selection.startOffset, maxOffset(start)));
        range.setEnd(end, Math.min(selection.endOffset, maxOffset(end)));
      } else {
        range.selectNodeContents(root);
        range.collapse(false);
      }
      if (selection?.backward) {
        sel.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
      } else {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch { /* ignore */ }
  };

  // Local image URLs, draggable flags and transform styles are derived from
  // data attributes and re-resolved asynchronously, so they are not part of an edit.
  // Neither is markup that the browser leaves behind and a page drawn again does not have.
  // An image on another server is the same content before and after it is loaded.
  const visualHistoryKey = (html) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    restoreStoredImages(template.content);
    for (const el of template.content.querySelectorAll('[style]')) {
      const style = Array.from(el.style, name => name + ':' + el.style.getPropertyValue(name)).sort().join(';');
      if (style) el.setAttribute('style', style);
      else el.removeAttribute('style');
    }
    for (const link of template.content.querySelectorAll('a')) ['target', 'rel'].forEach(name => link.removeAttribute(name));
    for (const img of template.content.querySelectorAll('img')) {
      if (img.hasAttribute('data-texure-image-id')) {
        img.removeAttribute('src');
        img.removeAttribute('draggable');
      } else if (img.hasAttribute('data-texure-image-path')) {
        img.setAttribute('src', img.getAttribute('data-texure-image-path'));
        img.removeAttribute('data-texure-image-path');
        img.removeAttribute('draggable');
      }
      if (img.hasAttribute('data-texure-img-width') || img.hasAttribute('data-texure-img-options')) img.removeAttribute('style');
    }
    return template.innerHTML;
  };

  const sameVisualContent = (a, b) => {
    if (a === b) return true;
    const [text, other] = [a, b].map(html => html.replace(/<[^>]*>/g, ''));
    return text === other && visualHistoryKey(a) === visualHistoryKey(b);
  };

  const rebaseVisualHistory = (root) => {
    const h = historyRef.current;
    if (h.root === root && h.now.html !== null && sameVisualContent(root.innerHTML, h.now.html)) h.now.html = root.innerHTML;
  };

  const showAllowedImages = (root) => {
    for (const placeholder of root.querySelectorAll(REMOTE_IMAGE)) {
      const template = document.createElement('template');
      template.innerHTML = sanitizeEditorHtml(placeholder.outerHTML);
      if (!template.content.querySelector(REMOTE_IMAGE)) placeholder.replaceWith(template.content);
    }
  };

  // The document stays the same, so this is neither an edit nor a step in the history.
  const loadRemoteImage = (placeholder) => {
    const root = visualEditorRef.current;
    const h = historyRef.current;
    const recorded = h.root === root && h.now.html !== null && sameVisualContent(root.innerHTML, h.now.html);
    const parent = placeholder.parentNode;
    const next = placeholder.nextSibling;
    allowImage(storedImage(placeholder).getAttribute('src'));
    showAllowedImages(root);
    for (const img of root.querySelectorAll('img')) applyImageTransformToDom(img);
    if (recorded) h.now.html = root.innerHTML;
    // The button that had the focus is gone.
    root.focus({ preventScroll: true });
    window.getSelection().collapse(parent, next ? Array.from(parent.childNodes).indexOf(next) : parent.childNodes.length);
  };

  const hydrateRestoredImages = (root) => {
    for (const img of root.querySelectorAll('img')) applyImageTransformToDom(img);
    const pending = resolveTexureImages();
    if (pending?.then) pending.then(() => rebaseVisualHistory(root), () => {});
  };

  const showHistoryEnds = () => {
    const { undo, redo } = historyRef.current;
    const next = { undo: undo.length > 0, redo: redo.length > 0 };
    setHistoryEnds(ends => ends.undo === next.undo && ends.redo === next.redo ? ends : next);
  };

  // The page now shows `source`. Text that this history has not seen was written by something else.
  const settleHistory = (root, source) => {
    const h = historyRef.current;
    absorb(h, source);
    h.root = root;
    if (root) h.now = { ...h.now, html: root.innerHTML, selection: captureVisualSelection(root) };
    showHistoryEnds();
  };

  // Calls that share a `gesture` object are one step, like a drag or a visit to a number field.
  const recordVisualChange = (root, inputType, gesture) => {
    const h = historyRef.current;
    if (h.restoring) return;
    const source = latexCodeRef.current;
    if (h.root !== root) {
      settleHistory(root, source);
      return;
    }
    h.seen = source;
    // An open equation editor is transient and owns handlers innerHTML cannot
    // restore; its committed result is recorded when it closes.
    if (root.querySelector(OPEN_MATH_EDITOR)) return;
    const html = root.innerHTML;
    if (h.now.html !== null && sameVisualContent(html, h.now.html)) {
      h.now.html = html;
      return;
    }
    const kind = /^insert(Text|CompositionText)$/.test(inputType || '') || inputType === 'compositionend'
      ? 'insert'
      : /^delete(Content|Word)/.test(inputType || '') ? inputType : null;
    const now = Date.now();
    const continues = gesture ? h.group === gesture
      : !!kind && h.group?.kind === kind && h.group.pane !== 'source' && now - h.group.time < 1000;
    const after = captureVisualSelection(root);
    record(h, { source, html, selection: after }, { pane: 'visual', continues, group: gesture || (kind ? { kind, time: now, after } : null) });
    showHistoryEnds();
  };

  // A change to the source that leaves the page content alone, such as its margins, is a step in the same history.
  const recordSourceEdit = ({ source, rootChange }, gesture) => {
    const h = historyRef.current;
    record(h, { ...h.now, source: source ?? h.now.source, html: h.root ? h.root.innerHTML : h.now.html },
      { pane: 'visual', continues: !!gesture && h.group === gesture, group: gesture || null, rootChange });
    showHistoryEnds();
  };

  const applyVisualSourceEdit = ({ start, end, text }, gesture) => {
    const source = latexCodeRef.current;
    const next = source.slice(0, start) + text + source.slice(end);
    if (next === source) return;
    recordSourceEdit({ source: next }, gesture);
    lastVisualSync.current.latex = next;
    latexCodeRef.current = next;
    setLatexCode(next);
  };

  const changePageLayout = (patch, gesture) => {
    const source = pageRoot ? pageRoot.read() : latexCodeRef.current;
    const edit = pageLayoutEdit(source, source === pageSource ? pageLayout : readPageLayout(source), patch);
    if (!edit) return;
    if (pageRoot) {
      const next = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
      recordSourceEdit({ rootChange: { path: pageRoot.path, before: source, after: next } }, gesture);
      pageRoot.write(next);
    } else applyVisualSourceEdit(edit, gesture);
    setImageOverlayTick(t => t + 1);
  };

  const openDiagram = marker => {
    const source = latexCodeRef.current;
    const root = visualEditorRef.current;
    const index = Array.from(root.querySelectorAll('.texure-tikz')).indexOf(marker);
    // Neighboring rich-text edits can move identical diagrams. Rebuild their source offsets in display order.
    const template = document.createElement('template');
    template.innerHTML = latexToHtml(source);
    const fresh = template.content.querySelectorAll('.texure-tikz')[index];
    if (!fresh || fresh.dataset.texureSource !== marker.dataset.texureSource) return;
    const raw = JSON.parse(fresh.dataset.texureSource);
    const start = splitLatexDocument(source).preamble.length + Number(fresh.dataset.texureTikzOffset);
    if (source.slice(start, start + raw.length) !== raw) return;
    clearImageSelection();
    if (fresh.querySelector('img')) setDiagram({ marker, raw, start });
    else navigateToSource({ start, end: start + raw.length });
  };

  const changeDiagram = (raw, gesture) => {
    const { marker, start } = diagram;
    const previous = JSON.parse(marker.dataset.texureSource);
    if (previous === raw || latexCodeRef.current.slice(start, start + previous.length) !== previous) return;
    const picture = tikzImage(raw);
    if (!picture) return;
    marker.dataset.texureSource = JSON.stringify(raw);
    Object.assign(marker.querySelector('img'), picture);
    applyVisualSourceEdit({ start, end: start + previous.length, text: raw }, gesture);
    setDiagram({ marker, start, raw });
  };

  // For DOM setup that is part of an already recorded edit, so it must not
  // become a step of its own or discard redo.
  const syncVisualWithoutHistory = (target) => {
    const h = historyRef.current;
    const wasRestoring = h.restoring;
    h.restoring = true;
    try {
      handleVisualInput({ target });
    } finally {
      h.restoring = wasRestoring;
    }
    const root = visualEditorRef.current;
    if (root && h.root === root) h.now = { ...h.now, html: root.innerHTML, source: latexCodeRef.current };
  };

  const breakVisualHistoryGroup = () => {
    historyRef.current.group = null;
  };

  const isOnScreen = (element) => {
    const [box, pane] = [element, visualScrollRef.current].map(item => item?.getBoundingClientRect());
    return !box || !pane || (box.bottom > pane.top && box.top < pane.bottom);
  };

  // Puts the caret at the first block with other text than on the page before, or else with another look.
  const placeCaretAtChange = (root, previousHtml) => {
    const template = document.createElement('template');
    template.innerHTML = previousHtml;
    const before = template.content.childNodes;
    const firstChange = read => Array.from(root.childNodes).findIndex((node, i) => !before[i] || read(node) !== read(before[i]));
    let at = firstChange(node => node.textContent.trim());
    if (at < 0) at = firstChange(node => node.outerHTML ?? '');
    if (at < 0) at = root.childNodes.length - 1;
    root.focus();
    if (at < 0) return;
    const block = root.childNodes[at];
    const range = document.createRange();
    if (block.nodeType === 1 && block.matches('[contenteditable="false"]')) range.setStartAfter(block);
    else range.selectNodeContents(block);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  };

  // Takes back or repeats the last step in this file, whichever pane it was made in. The caret goes to the place that
  // changed, in the pane that has the focus.
  const runHistory = (direction, wantedPane) => {
    const root = visualEditorRef.current;
    const input = sourcePaneRef.current?.querySelector('textarea[aria-label="LaTeX source"]');
    const h = historyRef.current;
    if (h.restoring) return false;
    if (root) {
      if (h.root !== root || root.querySelector(OPEN_MATH_EDITOR)) return false;
      if (h.now.html !== null) recordVisualChange(root);
    }
    // This step's own change to the root file, while the file still has it.
    const rootAfter = ({ rootChange }) => {
      const file = projectFile?.root;
      if (!rootChange || file?.path !== rootChange.path) return null;
      const [now, then] = direction === 'undo' ? [rootChange.after, rootChange.before] : [rootChange.before, rootChange.after];
      return replay(file.read(), now, then);
    };
    const { source: previous, html: previousHtml } = h.now;
    const pageBefore = root?.innerHTML;
    // Margins that another file has set since cover those of a step from the Layout tab. Taking them back shows nothing.
    const looksSame = (a, b) => splitLatexDocument(a).body === splitLatexDocument(b).body && samePageLayout(a, b);
    const entry = travel(h, direction, root && captureVisualSelection(root), state => {
      if (state.source !== previous && (state.pane === 'source' || !looksSame(state.source, previous))) return true;
      if (root && state.html !== null && previousHtml !== null && !sameVisualContent(state.html, previousHtml)) return true;
      const next = rootAfter(state);
      return next !== null && !looksSame(next, projectFile.root.read());
    });
    if (!entry) {
      showHistoryEnds();
      return false;
    }
    if (entry.pane !== 'source' && projectFile) amend(h, entry, projectFile.keepPackages(entry.source));
    const nextRoot = rootAfter(entry);
    const pane = (wantedPane ?? entry.pane) === 'source' && input ? 'source' : root ? 'visual' : 'source';
    h.restoring = true;
    try {
      clearImageSelection();
      if (root && entry.html !== null) {
        root.innerHTML = entry.html;
        showAllowedImages(root);
        for (const block of root.querySelectorAll('.texure-codeblock')) {
          const textarea = block.querySelector('textarea');
          const encoded = block.getAttribute('data-texure-code');
          if (textarea && encoded != null) {
            try { textarea.value = decodeURIComponent(encoded); } catch { /* ignore */ }
          }
          const select = block.querySelector('select');
          if (select) select.value = block.getAttribute('data-texure-code-lang') || select.value;
        }
        handleVisualInput();
        // The page writes its own spelling of the source. The step had the exact text.
        latexCodeRef.current = entry.source;
        lastVisualSync.current.latex = entry.source;
        h.seen = entry.source;
        setLatexCode(entry.source);
        hydrateRestoredImages(root);
        h.now.html = root.innerHTML;
      } else {
        latexCodeRef.current = entry.source;
        // Draws the page, so the caret can be placed in it.
        flushSync(() => setLatexCode(entry.source));
      }
      if (nextRoot !== null) projectFile.root.restore(nextRoot);
      if (pane === 'visual') {
        if (entry.selection && entry.html !== null && entry.pane !== 'source') restoreVisualSelection(root, entry.selection);
        else placeCaretAtChange(root, pageBefore);
        const focus = window.getSelection()?.focusNode;
        const element = focus?.nodeType === 1 ? focus : focus?.parentElement;
        if (element && root.contains(element) && !isOnScreen(element)) element.scrollIntoView?.({ block: 'center' });
        h.now.selection = captureVisualSelection(root);
      } else if (input && entry.source !== previous) {
        const place = placeOfChange(previous, entry.source);
        setSelectionRequest({ start: place, end: place });
      }
      if (root) syncVisualFormatting();
    } finally {
      h.restoring = false;
    }
    if (pane === 'visual') saveEditorSelection();
    showHistoryEnds();
    return true;
  };
  const runVisualHistory = (direction) => runHistory(direction, 'visual');
  runHistoryRef.current = runHistory;
  useHistoryKeys(runHistory);

  // Sync: Visual -> LaTeX
  const handleVisualInput = (e, gesture) => {
    if (!visualEditorRef.current) return;
    if (!visualEditorRef.current.firstChild) {
      visualEditorRef.current.innerHTML = EMPTY_PAGE;
      if (isSelectionInsideVisualEditor()) window.getSelection().collapse(visualEditorRef.current.firstChild, 0);
    }
    cleanupEmptyInlineCode();
    numberFootnotes(visualEditorRef.current);
    syncVisualFormatting();

    const target = e?.target;
    if (target?.matches?.('table.texure-table textarea')) {
      target.defaultValue = target.value.startsWith('\n') ? '\n' + target.value : target.value;
      target.rows = target.value.split('\n').length;
    }
    if (target?.matches?.('.texure-custom-latex textarea')) {
      target.parentElement.setAttribute('data-texure-source', JSON.stringify(target.value));
      target.defaultValue = target.value;
      target.rows = target.value.split('\n').length;
    }
    const codeBlock = target?.closest?.('.texure-codeblock');
    if (codeBlock && target.matches('textarea')) {
      target.rows = target.value.split('\n').length;
      codeBlock.setAttribute('data-texure-code', encodeURIComponent(target.value.toWellFormed()));
    } else if (codeBlock && target.matches('select')) {
      codeBlock.setAttribute('data-texure-code-lang', target.value);
    }
    const currentHtml = visualEditorRef.current.innerHTML;
    const isEditingMath = !!visualEditorRef.current.querySelector(OPEN_MATH_EDITOR);
    const hasLiteralField = !!visualEditorRef.current.querySelector(LITERAL_TEXT_FIELDS) || target?.matches?.('.texure-custom-latex textarea');
    const maybeClean = maybeSanitizeEditorHtml(currentHtml);
    // Avoid clobbering dynamically-attached listeners (math input, confirm button, live preview)
    // by rewriting innerHTML while a math element is being edited.
    if (!isEditingMath && !hasLiteralField && maybeClean !== currentHtml) {
      visualEditorRef.current.innerHTML = maybeClean;
    }
    const bodyContent = htmlToLatex(maybeClean === currentHtml ? visualEditorRef.current : maybeClean);
    if (projectFile) {
      const before = projectFile.root?.read();
      projectFile.editBody(bodyContent);
      latexCodeRef.current = projectFile.read();
      const after = projectFile.root?.read();
      const h = historyRef.current;
      if (before !== after && !h.restoring) h.rootChange = joinRootChanges(h.rootChange, { path: projectFile.root.path, before, after });
    } else {
      const requiredPkgs = inferRequiredPackages(bodyContent);
      latexCodeRef.current = replaceDocumentBody(latexCodeRef.current, bodyContent, preamble =>
        ensureListingPreamble(ensureUsePackagesInPreamble(preamble, requiredPkgs), bodyContent));
      setLatexCode(latexCodeRef.current);
    }
    lastVisualSync.current = { root: visualEditorRef.current, latex: latexCodeRef.current };
    historyRef.current.seen = latexCodeRef.current;
    const native = e?.nativeEvent || e;
    if (!native?.isComposing) recordVisualChange(visualEditorRef.current, native?.inputType, gesture);
  };

  const insertHtmlAtSelection = (html) => {
    const sel = window.getSelection?.();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    const anchor = range.startContainer;
    const element = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    const widget = element?.closest('[contenteditable="false"]');
    if (range.collapsed && widget) {
      range.setStartAfter(widget);
      range.collapse(true);
    }
    range.deleteContents();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const frag = tpl.content;
    const start = range.startContainer;
    const paragraph = (start.nodeType === 1 ? start : start.parentElement)?.closest('p,h1,h2,h3,h4');
    // The paragraph that continues after an inserted block, so typing goes on there.
    let next = null;
    if (paragraph && frag.firstElementChild?.matches('div,p,pre,ul,ol,blockquote,table')) {
      // Insert block widgets between paragraphs, including at a caret in the middle of a styled run.
      const tail = range.cloneRange();
      tail.setEnd(paragraph, paragraph.childNodes.length);
      const rest = tail.extractContents();
      range.setStartAfter(paragraph);
      range.collapse(true);
      if (rest.textContent || rest.querySelector('img, [contenteditable="false"]')) {
        const after = paragraph.cloneNode(false);
        after.append(rest);
        if (frag.lastElementChild?.matches('p') && frag.lastElementChild.innerHTML === '<br>') frag.lastElementChild.remove();
        paragraph.after(after);
        next = after;
      }
    }
    const last = frag.lastChild;
    range.insertNode(frag);
    if (last) {
      if (last.matches?.('p') && last.innerHTML === '<br>') next = last;
      if (next) range.setStart(next, 0);
      else range.setStartAfter(last);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      if (last.matches?.('table.texure-table')) last.querySelector('textarea')?.select();
    }
    return true;
  };

  const appendHtmlToVisualEditorEnd = (html) => {
    const root = visualEditorRef.current;
    if (!root) return false;
    try {
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      root.appendChild(tpl.content);
      root.focus();
      const r = document.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      const sel = window.getSelection?.();
      if (!sel) return true;
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    } catch {
      return false;
    }
  };

  const appendTextToVisualEditorEnd = (text) => {
    const root = visualEditorRef.current;
    if (!root) return false;
    try {
      root.appendChild(document.createTextNode(String(text ?? '')));
      root.focus();
      const r = document.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      const sel = window.getSelection?.();
      if (!sel) return true;
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    } catch {
      return false;
    }
  };

  const deleteCodeBlockAtSelection = (event, backward) => {
    const root = visualEditorRef.current;
    const sel = window.getSelection();
    const range = sel.rangeCount ? sel.getRangeAt(0) : null;
    const block = codeBlockToDelete(root, event.target, range, backward);
    if (!block) return false;
    event.preventDefault();
    const history = historyRef.current;
    if (history.root === root) history.now.selection = captureVisualSelection(root);
    const caret = event.target === root && range.collapsed ? range : document.createRange();
    if (caret !== range) {
      caret.setStartBefore(block);
      caret.collapse(true);
    }
    block.remove();
    root.focus();
    sel.removeAllRanges();
    sel.addRange(caret);
    handleVisualInput();
    return true;
  };

  const slashMenuPosition = (selection) => {
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    return {
      top: Math.max(4, Math.min(rect.bottom + 4, window.innerHeight - 120)),
      left: Math.max(4, Math.min(rect.left, window.innerWidth - 168)),
    };
  };

  const updateSlashMenu = (e) => {
    const event = e.nativeEvent;
    if (!slashMenu && (event.inputType !== 'insertText' || event.data !== '/')) return;
    const root = visualEditorRef.current;
    const selection = window.getSelection();
    const command = e.target === root && !event.isComposing && !inlineCodeArmedRef.current &&
      slashCommandRange(root, selection);
    const options = command && matchSlashCommands(command.query);
    if (!command || (slashMenu && command.block !== slashMenu.block)) {
      setSlashMenu(null);
      return;
    }
    setSlashMenu({ options, block: command.block, index: 0, ...slashMenuPosition(selection) });
  };

  const chooseSlashCommand = (name) => {
    setSlashMenu(null);
    const selection = window.getSelection();
    const command = slashCommandRange(visualEditorRef.current, selection);
    if (!command || command.block !== slashMenu?.block || !matchSlashCommands(command.query).includes(name)) return;
    command.prefix.deleteContents();
    selection.removeAllRanges();
    selection.addRange(command.prefix);
    saveEditorSelection();
    if (name === 'Equation') insertMathElement(true);
    if (name === 'Code block') openCodeInsert('block');
    if (name === 'Page break') insertBreak('page');
  };

  const slashOpen = Boolean(slashMenu?.options.length);
  const slashActive = Boolean(slashMenu);
  useEffect(() => {
    if (!slashActive) return;
    const dismiss = () => setSlashMenu(null);
    const reposition = () => {
      const selection = window.getSelection();
      if (!slashCommandRange(visualEditorRef.current, selection)) return dismiss();
      const position = slashMenuPosition(selection);
      setSlashMenu(current => current && { ...current, ...position });
    };
    const outside = (event) => {
      if (!event.target.closest('#texure-slash-menu')) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
    };
  }, [slashActive]);

  const handleVisualKeyDown = (e) => {
    try {
      if (!e || !e.key) return;
      const target = e.target;
      if (target.matches('input.texure-footnote') || target.closest(REMOTE_IMAGE)) return;
      if (slashMenu && target === e.currentTarget) {
        const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
        if (plain && slashOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const count = slashMenu.options.length;
          const step = e.key === 'ArrowUp' ? -1 : 1;
          setSlashMenu({ ...slashMenu, index: (slashMenu.index + step + count) % count });
          return;
        }
        if (plain && ((slashOpen && e.key === 'Enter') || e.key === 'Escape')) {
          e.preventDefault();
          if (e.key === 'Enter') chooseSlashCommand(slashMenu.options[slashMenu.index]);
          else setSlashMenu(null);
          return;
        }
        const editsQuery = e.key === 'Shift' || e.key === 'Backspace' || e.key === 'Delete' || e.key.length === 1;
        if (!editsQuery || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) setSlashMenu(null);
      }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.nativeEvent?.isComposing && e.keyCode !== 229) {
        if (e.key.startsWith('Arrow') && moveAcrossCodeBlock(visualEditorRef.current, target, e.key)) {
          e.preventDefault();
          return;
        }
        if (e.key === 'Escape' && target.matches('.texure-codeblock textarea')) {
          e.preventDefault();
          target.closest('.texure-codeblock').focus();
          return;
        }
        if (e.key === 'Enter' && target.matches('.texure-codeblock')) {
          e.preventDefault();
          target.querySelector('textarea')?.focus();
          return;
        }
        if ((e.key === 'Backspace' || e.key === 'Delete') && deleteCodeBlockAtSelection(e, e.key === 'Backspace')) return;
      }

      const command = visualShortcut(e.nativeEvent);
      if (command) {
        const history = command === 'undo' || command === 'redo';
        if (target !== e.currentTarget && !(history && target.matches(`.texure-codeblock, ${LITERAL_TEXT_FIELDS}`))) return;
        e.preventDefault();
        if (history) runVisualHistory(command);
        else if (!e.repeat) {
          if (command === 'inlineCode') {
            toggleInlineCodeMark();
            syncVisualFormatting();
          } else {
            execCmd(command);
          }
        }
        return;
      }

      if (target.matches('.texure-codeblock')) return;

      // If inline-code is armed and user types a printable key, create code on the fly.
      if (
        target === e.currentTarget && inlineCodeArmedRef.current &&
        e.key &&
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        ensureVisualEditorSelection();
        const sel = window.getSelection?.();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          const codeEl = document.createElement('code');
          codeEl.className = 'texure-inline-code';
          const textNode = document.createTextNode(e.key);
          codeEl.appendChild(textNode);
          range.insertNode(codeEl);

          const r = document.createRange();
          r.setStart(textNode, textNode.length);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
          inlineCodeArmedRef.current = false;
          handleVisualInput();
          syncVisualFormatting();
        }
        return;
      }

      // Inline code: behave like other marks (Enter exits; removing last char clears the mark).
      if (e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete') {
        // Don't interfere with real inputs/textareas (math editor, code block editor).
        if (target && target.tagName) {
          const tag = target.tagName.toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        }

        if (e.key === 'Enter') inlineCodeArmedRef.current = false;

        const codeEl = getInlineCodeAtSelection();
        if (codeEl) {
          const caret = getCaretTextOffsetWithin(codeEl);
          const total = caret?.total ?? stripZeroWidth(codeEl.textContent || '').length;

          if ((e.key === 'Backspace' || e.key === 'Delete') && total === 0) {
            e.preventDefault();
            unwrapEmptyInlineCode(codeEl);
            handleVisualInput();
            syncVisualFormatting();
            return;
          }

          // When at the end of inline code, Enter should exit the code mark.
          if (e.key === 'Enter' && caret && caret.before === caret.total) {
            e.preventDefault();
            try {
              const sel = window.getSelection?.();
              if (sel) {
                const r = document.createRange();
                r.setStartAfter(codeEl);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
              }
            } catch { /* ignore */ }
            execCmd('insertParagraph');
            syncVisualFormatting();
            return;
          }
        }
      }

      if (e.key !== 'Tab' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (target && target.tagName && target.tagName.toLowerCase() === 'textarea' && target.closest) {
        const codeBlock = target.closest('.texure-codeblock');
        if (codeBlock) {
          const textarea = target;
          const value = String(textarea.value || '');
          const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
          const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : value.length;

          let replaceStart = start;
          let replaceEnd = end;
          let replacement = '\t';
          if (e.shiftKey || start !== end) {
            replaceStart = value.lastIndexOf('\n', start - 1) + 1;
            // A selection ending at column zero does not include that line.
            const lastLineEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
            const blockEnd = value.indexOf('\n', lastLineEnd);
            replaceEnd = blockEnd < 0 ? value.length : blockEnd;
            const lines = value.slice(replaceStart, replaceEnd).split('\n');
            replacement = lines
              .map((line) => (e.shiftKey ? line.replace(/^(\t| {1,2})/, '') : `\t${line}`))
              .join('\n');
            if (replacement === value.slice(replaceStart, replaceEnd)) return;
          }
          e.preventDefault();
          const expected = value.slice(0, replaceStart) + replacement + value.slice(replaceEnd);
          breakVisualHistoryGroup();
          // execCommand keeps the edit on the textarea's native undo stack.
          textarea.setSelectionRange(replaceStart, replaceEnd);
          let inserted = false;
          try { inserted = document.execCommand('insertText', false, replacement); } catch { /* ignore */ }
          if (!inserted || textarea.value !== expected) textarea.value = expected;
          if (start === end && !e.shiftKey) {
            textarea.setSelectionRange(start + 1, start + 1);
          } else if (start === end) {
            const removed = (replaceEnd - replaceStart) - replacement.length;
            const caret = Math.max(replaceStart, start - removed);
            textarea.setSelectionRange(caret, caret);
          } else {
            textarea.setSelectionRange(replaceStart, replaceStart + replacement.length);
          }

          handleVisualInput({ target: textarea });
          return;
        }
      }

      const table = target.closest?.('table.texure-table');
      if (table && target.matches('textarea')) {
        const cells = Array.from(table.querySelectorAll('textarea'));
        const next = cells[cells.indexOf(target) + (e.shiftKey ? -1 : 1)];
        if (next) {
          e.preventDefault();
          next.focus();
          next.select();
        } else {
          const range = document.createRange();
          if (e.shiftKey) range.setStartBefore(table);
          else range.setStartAfter(table);
          range.collapse(true);
          visualEditorRef.current.focus();
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          e.preventDefault();
        }
        return;
      }

      // If focus is inside an actual input/textarea (math editor), let Tab behave normally.
      if (target && target.tagName) {
        const tag = target.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      }

      if (applyVisualIndentDelta(e.shiftKey ? -24 : 24)) e.preventDefault();
    } catch { /* ignore */ }
  };

  // The blocks that paragraph formatting applies to: the innermost ones with selected content, or the one with the caret.
  // `create` turns loose text or an empty page into a paragraph. The range moves along with its text.
  const blocksInRange = (range, create) => {
    const root = visualEditorRef.current;
    if (!root || !range || !root.contains(range.commonAncestorContainer)) return [];
    if (range.collapsed && range.startContainer === root) {
      // A fresh editable may have just a <br>, or its caret between top-level nodes.
      const next = root.childNodes[range.startOffset];
      let child = next || root.lastChild;
      if (!child || child.nodeName === 'BR') {
        if (!create) return [];
        const paragraph = document.createElement('p');
        if (child) child.replaceWith(paragraph);
        else root.append(paragraph);
        paragraph.append(document.createElement('br'));
        child = paragraph;
      }
      if (child.nodeType === 1 && child.matches('[contenteditable="false"],pre,.texure-codeblock')) return [];
      range.selectNodeContents(child);
      range.collapse(!!next || child.nodeName === 'P' && !child.textContent);
    }
    if (!range.collapsed) {
      const blocks = Array.from(root.querySelectorAll('p, div, li, h1, h2, h3, h4, blockquote')).filter((node) => {
        if (node.closest('.texure-codeblock, .math-inline, .math-block, [contenteditable="false"]')) return false;
        return rangeSelectsBlockContent(range, node);
      });
      const selected = blocks.filter((node) => !blocks.some((other) => other !== node && node.contains(other)));
      if (selected.length) return selected;
    }
    const { startContainer: startNode, startOffset, endContainer: endNode, endOffset } = range;
    const block = (startNode.nodeType === 1 ? startNode : startNode.parentElement)?.closest('p, div, li, h1, h2, h3, h4, blockquote');
    if (!block || !root.contains(block) || block.closest('.texure-codeblock, .math-inline, .math-block, [contenteditable="false"]')) return [];
    if (block !== root) return [block];
    if (!create) return [];
    let first = startNode;
    if (first === root) first = root.childNodes[startOffset] || root.childNodes[startOffset - 1];
    while (first?.parentNode && first.parentNode !== root) first = first.parentNode;
    const isBlock = (node) => node.nodeType === Node.ELEMENT_NODE &&
      /^(P|DIV|UL|OL|LI|H1|H2|H3|H4|BLOCKQUOTE|PRE)$/.test(node.tagName);
    if (!first || isBlock(first) || startNode === root || endNode === root) return [];
    while (first.previousSibling && !isBlock(first.previousSibling)) first = first.previousSibling;
    // Never move an unrelated block or a selection that crosses block boundaries.
    const run = [];
    for (let node = first; node && !isBlock(node); node = node.nextSibling) run.push(node);
    if (!run.some(node => node === endNode || node.contains?.(endNode))) return [];
    const paragraph = document.createElement('p');
    root.insertBefore(paragraph, first);
    for (const node of run) paragraph.appendChild(node);
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return [paragraph];
  };

  // The same for the selection, which stays on its text when that gets a paragraph.
  const blocksInSelection = (create) => {
    const sel = window.getSelection?.();
    if (!sel?.rangeCount) return [];
    const range = sel.getRangeAt(0).cloneRange();
    const { startContainer, startOffset } = range;
    const blocks = blocksInRange(range, create);
    if (range.startContainer !== startContainer || range.startOffset !== startOffset || sel.getRangeAt(0).startContainer !== startContainer) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return blocks;
  };

  const applyVisualIndentDelta = (deltaPx) => {
    try {
      if (!isSelectionInsideVisualEditor()) return false;
      let changed = false;
      for (const block of blocksInSelection(deltaPx > 0)) {
        const cur = block.style.marginLeft ? parseFloat(getComputedStyle(block).marginLeft) || 0 : 0;
        const next = Math.max(0, Math.min(720, cur + (Number(deltaPx) || 0)));
        if (next === cur) continue;
        if (next > 0.1) block.style.marginLeft = `${next}px`;
        else block.style.removeProperty('margin-left');
        changed = true;
      }
      if (changed) handleVisualInput();
      return changed;
    } catch {
      return false;
    }
  };

  // Ribbon fields take the focus, so these read the selection that the page had last.
  const pageRange = () => {
    if (isSelectionInsideVisualEditor()) saveEditorSelection();
    const range = savedSelectionRef.current;
    return range && visualEditorRef.current?.contains(range.commonAncestorContainer) ? range : null;
  };
  const columnSection = (range) => {
    const node = range?.commonAncestorContainer;
    return (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.texure-columns') ?? null;
  };

  const syncParagraph = () => {
    const range = pageRange();
    const root = visualEditorRef.current;
    const formats = blocksInRange(range?.cloneRange(), false).map(readParagraphFormat);
    // The first change on an empty page makes its first paragraph.
    if (range && !formats.length && !root.textContent && [...root.childNodes].every(node => node.nodeName === 'BR')) {
      formats.push(readParagraphFormat(document.createElement('p')));
    }
    const common = formats.length ? Object.fromEntries(Object.entries(formats[0]).map(([field, value]) =>
      [field, formats.every(format => format[field] === value) ? value : null])) : null;
    setParagraph(previous => JSON.stringify(previous) === JSON.stringify(common) ? previous : common);
    setSectionColumns(Number(columnSection(range)?.style.columnCount) || null);
  };

  const changeParagraph = (patch, gesture) => {
    const blocks = blocksInRange(pageRange(), true);
    if (!blocks.length) return;
    for (const block of blocks) writeParagraphFormat(block, patch);
    handleVisualInput(null, gesture);
    updateImageOverlay();
  };

  // Columns apply to the section with the caret, to selected text, or to the whole document, as in Word. The class option
  // sets a whole document in two columns, because figures cannot float inside a multicols environment.
  const changeColumns = (count) => {
    const root = visualEditorRef.current;
    const range = pageRange();
    const section = columnSection(range);
    const whole = !range || range.collapsed || pageLayout?.columns === 2;
    const gesture = {};
    if (!section && whole && pageLayout && count < 3) {
      changePageLayout({ columns: count }, gesture);
      return;
    }
    const topLevel = (node) => {
      while (node && node.parentNode !== root) node = node.parentNode;
      return node;
    };
    if (!root.childNodes.length) root.append(document.createElement('p'));
    let nodes = section ? [section] : Array.from(root.childNodes);
    if (!section && !whole) {
      const first = nodes.indexOf(topLevel(range.startContainer) ?? root.childNodes[range.startOffset]);
      const last = nodes.indexOf(topLevel(range.endContainer) ?? root.childNodes[Math.max(0, range.endOffset - 1)]);
      nodes = nodes.slice(first, last + 1);
    }
    const floats = nodes.some(node => node.nodeType === 1 && [node, ...node.querySelectorAll('[data-texure-source]')].some(element =>
      /\\begin\s*\{(?:figure|table)\}/.test(element.getAttribute('data-texure-source') || '')));
    if (count > 1 && floats) {
      alert('LaTeX leaves out floating figures and tables inside these columns. Select text without them, or use two columns for the whole document.');
      return;
    }
    // Three columns are a section around all the text, which cannot sit inside the two columns of the class.
    if (!section && whole && pageLayout) changePageLayout({ columns: 1 }, gesture);
    const kept = range && [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
    if (section && count > 1) section.style.columnCount = String(count);
    else {
      const marker = document.createComment('');
      nodes[0].before(marker);
      const content = document.createDocumentFragment();
      content.append(...nodes);
      for (const columns of content.querySelectorAll('.texure-columns')) {
        // A column break outside columns is an error in LaTeX.
        for (const columnBreak of columns.querySelectorAll('.texure-column-break')) columnBreak.remove();
        columns.replaceWith(...columns.childNodes);
      }
      if (count > 1) {
        const columns = document.createElement('div');
        columns.className = 'texure-columns';
        columns.style.columnCount = String(count);
        columns.append(content);
        marker.replaceWith(columns);
      } else marker.replaceWith(content);
    }
    if (kept && root.contains(kept[0]) && root.contains(kept[2])) {
      // Moving the nodes moved the range to their parent.
      try { range.setStart(kept[0], kept[1]); range.setEnd(kept[2], kept[3]); } catch { /* The page itself lost children. */ }
      restoreEditorSelection();
    }
    handleVisualInput(null, gesture);
  };

  const insertTextAtSelection = (text) => {
    const sel = window.getSelection?.();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  };

  const insertParagraphAtSelection = () => {
    const root = visualEditorRef.current;
    if (!root) return false;
    if (!ensureVisualEditorSelection()) return false;
    try {
      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);
      const container = range.startContainer?.nodeType === 1 ? range.startContainer : range.startContainer?.parentElement;
      const el = container?.closest ? container : null;
      const block = el?.closest?.('p, div, li, h1, h2, h3, h4, blockquote');

      const placeCaretIn = (node) => {
        try {
          const r = document.createRange();
          r.setStart(node, 0);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        } catch { /* ignore */ }
      };

      if (block && root.contains(block) && block !== root) {
        if (String(block.tagName || '').toLowerCase() === 'li') {
          const li = document.createElement('li');
          li.appendChild(document.createElement('br'));
          block.insertAdjacentElement('afterend', li);
          placeCaretIn(li);
          return true;
        }
        const p = document.createElement('p');
        p.appendChild(document.createElement('br'));
        block.insertAdjacentElement('afterend', p);
        placeCaretIn(p);
        return true;
      }

      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      root.appendChild(p);
      placeCaretIn(p);
      return true;
    } catch {
      return false;
    }
  };

  const isSafeLinkUrl = (raw) => {
    const url = String(raw ?? '').trim();
    if (!url) return false;
    if (/^\s*javascript:/i.test(url)) return false;
    if (/^\s*data:/i.test(url)) return false;
    return true;
  };

  const createLinkAtSelection = (rawUrl) => {
    if (!isSafeLinkUrl(rawUrl)) return false;
    if (!ensureVisualEditorSelection()) return false;
    const url = String(rawUrl).trim();
    try {
      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);

      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');

      if (range.collapsed) {
        a.textContent = url;
        range.insertNode(a);
        range.setStartAfter(a);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }

      try {
        range.surroundContents(a);
        return true;
      } catch {
        const frag = range.extractContents();
        a.appendChild(frag);
        range.insertNode(a);
        range.setStartAfter(a);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }
    } catch {
      return false;
    }
  };

  const stripZeroWidth = (text) => String(text || '').replace(/[\u200B\uFEFF]/g, '');

  const isSelectionInsideVisualEditor = () => {
    const root = visualEditorRef.current;
    const sel = window.getSelection?.();
    if (!root || !sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const node = container?.nodeType === 1 ? container : container?.parentNode;
    return !!node && root.contains(node);
  };

  const getInlineCodeAtSelection = () => {
    try {
      const sel = window.getSelection?.();
      const node = sel?.anchorNode;
      if (!node) return null;
      const el = node.nodeType === 1 ? node : node.parentElement;
      const codeEl = el?.closest?.('code.texure-inline-code');
      if (!codeEl) return null;
      if (codeEl.closest('pre') || codeEl.closest('.texure-codeblock')) return null;
      return codeEl;
    } catch {
      return null;
    }
  };

  const getCaretTextOffsetWithin = (containerEl) => {
    try {
      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      if (!range.collapsed) return null;
      const r = range.cloneRange();
      r.setStart(containerEl, 0);
      const before = stripZeroWidth(r.toString());
      const total = stripZeroWidth(containerEl.textContent || '');
      return { before: before.length, total: total.length };
    } catch {
      return null;
    }
  };

  const unwrapEmptyInlineCode = (codeEl) => {
    try {
      if (!codeEl) return false;
      const txt = stripZeroWidth(codeEl.textContent || '');
      if (txt.length !== 0) return false;
      const placeholder = document.createTextNode('\u200b');
      codeEl.replaceWith(placeholder);
      try {
        const sel = window.getSelection?.();
        if (sel) {
          const r = document.createRange();
          r.setStart(placeholder, 1);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      } catch { /* ignore */ }
      return true;
    } catch {
      return false;
    }
  };

  const cleanupEmptyInlineCode = () => {
    try {
      const root = visualEditorRef.current;
      if (!root) return;
      const active = getInlineCodeAtSelection();
      const codes = Array.from(root.querySelectorAll('code.texure-inline-code'));
      for (const codeEl of codes) {
        if (codeEl.closest('pre') || codeEl.closest('.texure-codeblock')) continue;
        const txt = stripZeroWidth(codeEl.textContent || '');
        if (txt.length !== 0) continue;
        if (active === codeEl) unwrapEmptyInlineCode(codeEl);
        else codeEl.remove();
      }
    } catch { /* ignore */ }
  };

  const syncVisualFormatting = () => {
    try {
      const active = !!getInlineCodeAtSelection() || !!inlineCodeArmedRef.current;
      let monoSelection = false;
      const anchor = window.getSelection()?.anchorNode;
      const el = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
      const inProse = document.activeElement === visualEditorRef.current && visualEditorRef.current?.contains(el) &&
        !el.closest('[contenteditable="false"]');
      const bold = Boolean(inProse && document.queryCommandState('bold'));
      const italic = Boolean(inProse && document.queryCommandState('italic'));
      const underline = Boolean(inProse && document.queryCommandState('underline'));
      setSelectionMarks(prev => prev.bold === bold && prev.italic === italic && prev.underline === underline
        ? prev : { bold, italic, underline });
      if (el && visualEditorRef.current?.contains(el) && !el.closest('[contenteditable="false"]')) {
        const style = getComputedStyle(el);
        const family = style.fontFamily.includes('monospace') ? 'mono' : style.fontFamily.includes('sans-serif') ? 'sans' : 'serif';
        monoSelection = family === 'mono' && !window.getSelection().isCollapsed;
        const size = Math.round(parseFloat(style.fontSize));
        setSelectionFont(prev => prev?.family === family && prev.size === size ? prev : { family, size });
      }
      setIsInlineCodeActive(active || monoSelection);
      syncParagraph();
    } catch { /* ignore */ }
  };

  const handleVisualSelectionChange = () => {
    saveEditorSelection();
    syncVisualFormatting();
  };

  const ensureVisualEditorSelection = () => {
    const root = visualEditorRef.current;
    if (!root) return false;
    if (isSelectionInsideVisualEditor()) return true;
    // If focus moved to a toolbar control, restore the last editor selection so
    // formatting actions (font size/family) apply like bold/italic/underline.
    try {
      const saved = savedSelectionRef.current;
      const sel = window.getSelection?.();
      if (saved && sel) {
        const container = saved.commonAncestorContainer;
        const node = container?.nodeType === 1 ? container : container?.parentNode;
        if (node && root.contains(node)) {
          sel.removeAllRanges();
          sel.addRange(saved);
          return true;
        }
      }
    } catch { /* ignore */ }
    try {
      root.focus();
      const r = document.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      const sel = window.getSelection?.();
      if (!sel) return false;
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    } catch {
      return false;
    }
  };

  const saveEditorSelection = () => {
    try {
      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return;
      if (!isSelectionInsideVisualEditor()) return;
      savedSelectionRef.current = sel.getRangeAt(0).cloneRange();
    } catch { /* ignore */ }
  };

  const restoreEditorSelection = () => {
    try {
      if (visualEditorRef.current) visualEditorRef.current.focus();
      const range = savedSelectionRef.current;
      const sel = window.getSelection?.();
      if (!sel) return;
      if (range) {
        const root = visualEditorRef.current;
        const container = range.commonAncestorContainer;
        const node = container?.nodeType === 1 ? container : container?.parentNode;
        if (!root || (node && root.contains(node))) {
          sel.removeAllRanges();
          sel.addRange(range);
          return;
        }
      }
      ensureVisualEditorSelection();
    } catch { /* ignore */ }
  };

  const escapeHtml = (text) => {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const toggleInlineCodeMark = () => {
    try {
      ensureVisualEditorSelection();
      const sel = window.getSelection?.();
      if (!sel) return;

      if (!sel.rangeCount) return;
      if (!sel.isCollapsed) {
        if (formatInlineSelection(visualEditorRef.current, sel, 'inlineCode')) {
          inlineCodeArmedRef.current = false;
          saveEditorSelection();
          handleVisualInput();
        }
        return;
      }

      const codeEl = getInlineCodeAtSelection();
      if (codeEl) {
        // If caret is inside existing inline code, exit the mark without stripping previous formatting.
        try {
          const spacer = document.createTextNode('\u200b');
          codeEl.parentNode?.insertBefore(spacer, codeEl.nextSibling);
          const r = document.createRange();
          r.setStart(spacer, 1);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        } catch { /* ignore */ }
        inlineCodeArmedRef.current = false;
        syncVisualFormatting();
        return;
      }

      inlineCodeArmedRef.current = !inlineCodeArmedRef.current;
      syncVisualFormatting();
    } catch { /* ignore */ }
  };

  const handleVisualBeforeInput = (e) => {
    try {
      if (!inlineCodeArmedRef.current) return;

      const target = e?.target;
      if (target && target.tagName) {
        const tag = target.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      }

      // If we're already inside inline code, let the browser handle typing normally.
      if (getInlineCodeAtSelection()) return;

      if (!isSelectionInsideVisualEditor()) return;
      if (!ensureVisualEditorSelection()) return;

      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!range.collapsed) return;

      if (e.inputType === 'insertFromPaste') {
        const text = e.dataTransfer?.getData?.('text/plain');
        const plain = typeof text === 'string' ? text.replace(/\r?\n/g, ' ') : '';
        if (!plain) return;
        e.preventDefault();
        range.deleteContents();
        const codeEl = document.createElement('code');
        codeEl.className = 'texure-inline-code';
        const textNode = document.createTextNode(plain);
        codeEl.appendChild(textNode);
        range.insertNode(codeEl);
        const r = document.createRange();
        r.setStart(textNode, textNode.length);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        handleVisualInput();
        syncVisualFormatting();
        return;
      }

      if (e.inputType !== 'insertText' && e.inputType !== 'insertCompositionText') return;
      const data = typeof e.data === 'string' ? e.data : '';
      if (!data) return;
      if (data === '\n') return;

      e.preventDefault();
      range.deleteContents();
      const codeEl = document.createElement('code');
      codeEl.className = 'texure-inline-code';
      const textNode = document.createTextNode(data);
      codeEl.appendChild(textNode);
      range.insertNode(codeEl);

      const r = document.createRange();
      r.setStart(textNode, textNode.length);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      handleVisualInput();
      syncVisualFormatting();
    } catch { /* ignore */ }
  };

  // The browser drops form controls from what it copies or drags, including footnotes and images that are not loaded.
  // Returns the selected range when it holds one and the data was written here.
  const writeSelectionWithControls = (transfer, root) => {
    const selection = window.getSelection();
    if (!transfer || !selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    const contents = document.createElement('div');
    contents.append(range.cloneContents());
    if (!contents.querySelector(`input.texure-footnote, ${REMOTE_IMAGE}`)) return null;
    transfer.setData('text/html', contents.innerHTML);
    transfer.setData('text/plain', htmlToLatex(contents));
    return range;
  };

  const copyWithControls = (event) => {
    if (event.target.matches('input, textarea, select')) return;
    const range = writeSelectionWithControls(event.clipboardData, event.currentTarget);
    if (!range) return;
    event.preventDefault();
    if (event.type === 'cut') {
      range.deleteContents();
      handleVisualInput();
    }
  };

  const handleVisualPaste = (e, transfer = e.clipboardData) => {
    try {
      if (e.target.matches?.('textarea,input,select')) return;
      const html = transfer?.getData('text/html');
      const text = transfer?.getData('text/plain');
      if (!html && !text) return;
      e.preventDefault();
      ensureVisualEditorSelection();
      const rows = !inlineCodeArmedRef.current && !getInlineCodeAtSelection() && spreadsheetRows(text, html);
      if (rows) {
        const table = spreadsheetHtml(rows);
        if (!insertHtmlAtSelection(table)) appendHtmlToVisualEditorEnd(table);
      } else if (html) {
        const pasted = document.createElement('template');
        pasted.innerHTML = sanitizeEditorHtml(html);
        // Browsers and word processors spell out the spacing of every paragraph, chosen or not.
        for (const block of pasted.content.querySelectorAll('[style]')) {
          if (block.closest('[contenteditable="false"]')) continue;
          writeParagraphFormat(block, { right: null, firstLine: null, before: null, after: null });
        }
        if (!insertHtmlAtSelection(pasted.innerHTML)) appendHtmlToVisualEditorEnd(pasted.innerHTML);
      } else if (text) {
        if (!insertTextAtSelection(text)) appendTextToVisualEditorEnd(text);
      }
      handleVisualInput();
    } catch (err) {
      console.warn('Paste sanitize failed', err);
    }
  };

  const execCmd = (command, value = null) => {
    if (command === 'undo' || command === 'redo') {
      // Never use native undo here: it may apply a step from the source pane.
      runVisualHistory(command);
      return;
    }
    if (command === 'indent') {
      ensureVisualEditorSelection();
      applyVisualIndentDelta(24);
      if (visualEditorRef.current) visualEditorRef.current.focus();
      return;
    }
    if (command === 'outdent') {
      ensureVisualEditorSelection();
      applyVisualIndentDelta(-24);
      if (visualEditorRef.current) visualEditorRef.current.focus();
      return;
    }
    ensureVisualEditorSelection();
    const textStyle = command === 'bold' || command === 'italic' || command === 'underline';
    const typingStyle = textStyle && window.getSelection()?.isCollapsed;
    if (textStyle) {
      breakVisualHistoryGroup();
      // selectionchange may still be queued when the keyboard shortcut runs.
      const root = visualEditorRef.current;
      const history = historyRef.current;
      if (history.root === root) history.now.selection = captureVisualSelection(root);
    }
    const alignment = { justifyLeft: 'left', justifyCenter: 'center', justifyRight: 'right', justifyFull: 'justify' }[command];
    let changed = false;
    if (command === 'insertHTML') {
      const html = String(value ?? '');
      changed = insertHtmlAtSelection(html) || appendHtmlToVisualEditorEnd(html);
    } else if (command === 'insertText') {
      const text = String(value ?? '');
      changed = insertTextAtSelection(text) || appendTextToVisualEditorEnd(text);
    } else if (command === 'insertParagraph') {
      changed = insertParagraphAtSelection();
    } else if (command === 'createLink') {
      changed = createLinkAtSelection(value);
    } else if (command === 'insertImage') {
      const url = String(value ?? '').trim();
      if (url) {
        allowImage(url);
        const safeUrl = url.replace(/"/g, '&quot;');
        const html = `<img src="${safeUrl}" alt="" style="max-width:100%" />`;
        changed = insertHtmlAtSelection(`${html}<p><br></p>`) || appendHtmlToVisualEditorEnd(`${html}<p><br></p>`);
      }
    } else if (alignment || ['formatBlock', 'insertUnorderedList', 'insertOrderedList'].includes(command)) {
      // Loose text gets a paragraph to format.
      blocksInSelection(true);
      changed = formatBlocks(visualEditorRef.current, alignment ? 'align' : command, alignment ?? (String(value ?? '').toLowerCase() || 'p'));
      if (changed === null) alert('LaTeX cannot print \\verb inside a heading. Use inline code for it, or leave this text a paragraph.');
    } else {
      try {
        // Fall back to document.execCommand for bold, italic and underline.
        // Deprecated, but still widely supported and useful for this editor.
        changed = document.execCommand(command, false, value);
      } catch {
        console.warn('Unsupported editor command', command);
      }
    }
    if (changed) {
      if (visualEditorRef.current) visualEditorRef.current.focus();
      if (typingStyle) syncVisualFormatting();
      else handleVisualInput();
    }
  };

  const applyInlineStyleAtSelection = ({ fontSizePx, fontFamily } = {}) => {
    try {
      const root = visualEditorRef.current;
      if (!root) return false;
      if (!ensureVisualEditorSelection()) return false;

      const sel = window.getSelection?.();
      if (!sel || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);

      const common =
        range.commonAncestorContainer?.nodeType === 1
          ? range.commonAncestorContainer
          : range.commonAncestorContainer?.parentElement;
      if (!common || !root.contains(common)) return false;

      const blocked = common.closest?.(
        '.texure-codeblock, .math-inline, .math-block, pre, textarea, input, select, [contenteditable="false"]'
      );
      if (blocked && root.contains(blocked)) return false;
      const property = fontFamily != null ? 'fontFamily' : 'fontSize';
      const size = Math.round(Number(fontSizePx));
      if (fontFamily == null && !Number.isFinite(size)) return false;
      const value = fontFamily ?? `${Math.max(6, Math.min(96, size))}px`;

      if (!range.collapsed) {
        if (!formatInlineSelection(root, sel, property, value)) return false;
      } else {
        // Repeated changes before typing update the same pending style.
        let span = common.closest('span[style]');
        if (!span || stripZeroWidth(span.textContent) || span.closest('[contenteditable="false"]')) {
          span = document.createElement('span');
          const placeholder = document.createTextNode('\u200B');
          span.append(placeholder);
          range.insertNode(span);
          sel.collapse(placeholder, 1);
        }
        span.style[property] = value;
        root.focus();
      }
      saveEditorSelection();
      handleVisualInput();
      return true;
    } catch {
      return false;
    }
  };

  // Show project files in place. The element remembers the path that its LaTeX command names.
  const resolveProjectImages = (root) => {
    for (const img of root.querySelectorAll('img:not([data-texure-image-id])')) {
      const path = img.getAttribute('data-texure-image-path') ?? img.getAttribute('src');
      const file = projectFile.findImage(path);
      if (!file) continue;
      let url = texureImageUrlCache.current.get(file.content);
      if (!url) {
        url = URL.createObjectURL(new Blob([file.content], { type: file.type }));
        texureImageUrlCache.current.set(file.content, url);
      }
      img.setAttribute('data-texure-image-path', path);
      if (img.getAttribute('src') !== url) img.setAttribute('src', url);
      img.draggable = false;
    }
  };

  const resolveTexureImages = async () => {
    const root = visualEditorRef.current;
    if (!root) return;
    if (projectFile) resolveProjectImages(root);
    const imgs = Array.from(root.querySelectorAll('img[data-texure-image-id]'));
    if (!imgs.length) return;

    for (const img of imgs) {
      const id = img.getAttribute('data-texure-image-id');
      if (!id) continue;
      let url = texureImageUrlCache.current.get(id);
      if (!url) {
        try {
          const rec = await getImageRecord(id);
          const blob = rec?.blob;
          if (!blob) continue;
          url = URL.createObjectURL(blob);
          texureImageUrlCache.current.set(id, url);
        } catch {
          continue;
        }
      }
      if (img.getAttribute('src') !== url) img.setAttribute('src', url);
      try { img.draggable = false; } catch { /* ignore */ }
    }
  };

  const applyImageTransformToDom = (img) => {
    if (!img || img.closest('.texure-tikz')) return;
    // Options that the image controls cannot represent stay as written. Show their width when CSS has an equivalent.
    const written = img.getAttribute('data-texure-img-options');
    if (written !== null && !img.matches('[data-texure-img-width], [data-texure-img-angle]')) {
      const [, fraction, line, length] = /(?:^|,)\s*width\s*=\s*(?:(\d*\.?\d*)\s*\\((?:text|column|line)width)|(\d*\.?\d+\s*(?:cm|mm|in|pt|em|ex)))\s*(?:,|$)/.exec(written) || [];
      img.style.maxWidth = '100%';
      img.style.width = line ? `${Number(fraction || 1) * 100}%` : (length || '').replace(/\s/g, '');
      return;
    }
    const widthFracRaw = img.getAttribute('data-texure-img-width');
    const angleRaw = img.getAttribute('data-texure-img-angle');
    const xRaw = img.getAttribute('data-texure-img-x');
    const yRaw = img.getAttribute('data-texure-img-y');

    const widthFrac = widthFracRaw != null ? Number(widthFracRaw) : NaN;
    const angleDeg = angleRaw != null ? Number(angleRaw) : NaN;
    const x = xRaw != null ? Number(xRaw) : NaN;
    const y = yRaw != null ? Number(yRaw) : NaN;

    // Defaults
    if (!Number.isFinite(widthFrac) || widthFrac <= 0) img.setAttribute('data-texure-img-width', '1');
    if (!Number.isFinite(angleDeg)) img.setAttribute('data-texure-img-angle', '0');
    if (!Number.isFinite(x)) img.setAttribute('data-texure-img-x', '0');
    if (!Number.isFinite(y)) img.setAttribute('data-texure-img-y', '0');

    const widthFrac2 = Number(img.getAttribute('data-texure-img-width') || '1');
    const angleDeg2 = Number(img.getAttribute('data-texure-img-angle') || '0');
    const x2 = Number(img.getAttribute('data-texure-img-x') || '0');
    const y2 = Number(img.getAttribute('data-texure-img-y') || '0');

    img.style.maxWidth = '100%';
    img.style.height = 'auto';
    img.style.width = `${Math.max(0.05, Math.min(2, widthFrac2)) * 100}%`;
    img.style.transformOrigin = 'center center';
    const parts = [];
    if (x2 || y2) parts.push(`translate(${x2}px, ${y2}px)`);
    if (angleDeg2) parts.push(`rotate(${angleDeg2}deg)`);
    img.style.transform = parts.join(' ');
  };

  const clearImageSelection = () => {
    selectedImageElRef.current = null;
    setSelectedImageKey('');
    setImageOverlayRect(null);
    setImageOverlayTick((t) => t + 1);
  };

  const imageKeyForEl = (img) => {
    if (!img) return '';
    const id = img.getAttribute?.('data-texure-image-id');
    if (id) return `id:${id}`;
    const src = img.getAttribute?.('src') || '';
    return src ? `src:${src}` : '';
  };

  const selectImage = (img) => {
    if (!img) return;
    selectedImageElRef.current = img;
    setSelectedImageKey(imageKeyForEl(img));
    applyImageTransformToDom(img);
    setImageOverlayTick((t) => t + 1);
  };

  const updateImageOverlay = () => {
    const img = selectedImageElRef.current;
    if (!img || !document.contains(img)) {
      if (selectedImageElRef.current) clearImageSelection();
      return;
    }
    const rect = img.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      setImageOverlayRect(null);
      return;
    }
    setImageOverlayRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  };

  useEffect(() => {
    updateImageOverlay();
    const onUpdate = () => updateImageOverlay();
    window.addEventListener('resize', onUpdate);
    const scrollEl = visualScrollRef.current;
    if (scrollEl) scrollEl.addEventListener('scroll', onUpdate, { passive: true });
    return () => {
      window.removeEventListener('resize', onUpdate);
      if (scrollEl) scrollEl.removeEventListener('scroll', onUpdate);
    };
  }, [imageOverlayTick, activeTab, visualZoom]);

  const imageTransformRef = useRef(null);

  const startImageTransform = (mode, e, { resizeDir = 'se' } = {}) => {
    const img = selectedImageElRef.current;
    if (!img) return;
    e?.preventDefault?.();
    e?.stopPropagation?.();

    applyImageTransformToDom(img);
    const rect = img.getBoundingClientRect();
    let block = img.parentElement;
    while (block && block.parentElement && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
    const blockStyle = block ? getComputedStyle(block) : null;
    const contentW = block
      ? block.clientWidth - parseFloat(blockStyle.paddingLeft || '0') - parseFloat(blockStyle.paddingRight || '0')
      : 0;

    // Dragging a handle replaces the written options. Start from the size on screen, so rotating does not also resize.
    const written = img.getAttribute('data-texure-img-options');
    const startWidthAttr = written === null ? img.getAttribute('data-texure-img-width') :
      String(Math.round(Math.min(1, img.offsetWidth / (contentW || img.offsetWidth || 1)) * 1000) / 1000);
    const startWidthFrac = Number(startWidthAttr || '1') || 1;
    const startAngle = Number(img.getAttribute('data-texure-img-angle') || '0') || 0;
    const startX = Number(img.getAttribute('data-texure-img-x') || '0') || 0;
    const startY = Number(img.getAttribute('data-texure-img-y') || '0') || 0;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const startPointerAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);

    imageTransformRef.current = {
      mode,
      resizeDir,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRectW: rect.width,
      startLayoutW: img.offsetWidth,
      contentW: contentW > 0 ? contentW : img.offsetWidth || 1,
      startWidthAttr,
      startWidthFrac,
      startAngle,
      startX,
      startY,
      centerX,
      centerY,
      startPointerAngle,
      didChange: false,
    };

    const onMove = (ev) => {
      const st = imageTransformRef.current;
      const img2 = selectedImageElRef.current;
      if (!st || !img2) return;
      ev.preventDefault();

      const dx = ev.clientX - st.startClientX;
      const dy = ev.clientY - st.startClientY;
      if (st.mode !== 'move' && img2.hasAttribute('data-texure-img-options') && (dx || dy)) {
        img2.removeAttribute('data-texure-img-options');
        img2.setAttribute('data-texure-img-width', st.startWidthAttr);
      }

      if (st.mode === 'move') {
        const nx = Math.round(st.startX + dx);
        const ny = Math.round(st.startY + dy);
        if (nx !== st.startX || ny !== st.startY) st.didChange = true;
        img2.setAttribute('data-texure-img-x', String(nx));
        img2.setAttribute('data-texure-img-y', String(ny));
        applyImageTransformToDom(img2);
        updateImageOverlay();
        return;
      }

      if (st.mode === 'resize') {
        const dir = st.resizeDir;
        if (dx === 0) {
          if (st.startWidthAttr == null) img2.removeAttribute('data-texure-img-width');
          else img2.setAttribute('data-texure-img-width', st.startWidthAttr);
          applyImageTransformToDom(img2);
          updateImageOverlay();
          return;
        }
        const sign = dir.includes('w') ? -1 : 1;
        // Screen sizes include zoom and rotation; the drag scales the on-screen
        // box, and the saved width is a fraction of the layout column (\linewidth),
        // capped at the column because max-width keeps wider images from showing wider.
        const newW = Math.max(40, st.startRectW + sign * dx);
        const layoutW = st.startLayoutW * (newW / (st.startRectW || 1));
        const newFrac = Math.max(0.05, Math.min(1, layoutW / st.contentW));
        img2.setAttribute('data-texure-img-width', String(Math.round(newFrac * 1000) / 1000));
        applyImageTransformToDom(img2);
        updateImageOverlay();
        return;
      }

      if (st.mode === 'rotate') {
        const cur = Math.atan2(ev.clientY - st.centerY, ev.clientX - st.centerX);
        const delta = (cur - st.startPointerAngle) * (180 / Math.PI);
        const ang = Math.round((st.startAngle + delta) * 10) / 10;
        if (Math.abs(ang - st.startAngle) > 1e-6) st.didChange = true;
        img2.setAttribute('data-texure-img-angle', String(ang));
        applyImageTransformToDom(img2);
        updateImageOverlay();
      }
    };

    const onUp = (ev) => {
      try { ev?.preventDefault?.(); } catch { /* ignore */ }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const st = imageTransformRef.current;
      const img2 = selectedImageElRef.current;
      const didChange = st?.mode === 'resize'
        ? !!img2 && img2.getAttribute('data-texure-img-width') !== st.startWidthAttr
        : !!st?.didChange;
      imageTransformRef.current = null;
      if (didChange) handleVisualInput();
      updateImageOverlay();
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp, { passive: false });
  };

  useEffect(() => {
    resolveTexureImages();
    const root = visualEditorRef.current;
    if (!root) return;
    for (const img of Array.from(root.querySelectorAll('img'))) {
      applyImageTransformToDom(img);
    }
  }, [pageDraws, activeTab, splitPreviewMode]);

  useEffect(() => {
    if (!selectedImageKey) return;
    const root = visualEditorRef.current;
    if (!root) return;
    const cur = selectedImageElRef.current;
    if (cur && document.contains(cur)) {
      updateImageOverlay();
      return;
    }
    const [kind, rest] = selectedImageKey.split(':');
    let found = null;
    if (kind === 'id') {
      found = root.querySelector(`img[data-texure-image-id="${(rest || '').replace(/"/g, '\\"')}"]`);
    } else if (kind === 'src') {
      const want = rest || '';
      found = Array.from(root.querySelectorAll('img')).find((img) => (img.getAttribute('src') || '') === want) || null;
    }
    if (found) {
      selectedImageElRef.current = found;
      applyImageTransformToDom(found);
      setImageOverlayTick((t) => t + 1);
      updateImageOverlay();
    }
  }, [pageDraws, selectedImageKey, activeTab, splitPreviewMode]);

  const insertTexureImagesFromFiles = async (files) => {
    const imageFiles = Array.from(files || []).filter((f) => f && String(f.type || '').startsWith('image/'));
    if (!imageFiles.length) return;
    const root = visualEditorRef.current;

    for (const file of imageFiles) {
      let image;
      if (projectFile) {
        const path = await projectFile.addImage(file);
        // Saving takes a moment. Another file may be open by now, and its editor is a different element.
        if (!path || !root || visualEditorRef.current !== root) return;
        image = `src="${path}"`;
      } else {
        const { id } = await putImageFile(file);
        const url = URL.createObjectURL(file);
        texureImageUrlCache.current.set(id, url);
        image = `src="${url}" data-texure-image-id="${id}"`;
      }
      const alt = String(file.name || '').replace(/"/g, '&quot;');
      const html = `<img ${image} data-texure-img-width="1" data-texure-img-angle="0" data-texure-img-x="0" data-texure-img-y="0" alt="${alt}" style="max-width:100%" />`;
      ensureVisualEditorSelection();
      if (!insertHtmlAtSelection(`${html}<p><br></p>`)) appendHtmlToVisualEditorEnd(`${html}<p><br></p>`);
    }
    handleVisualInput();
    resolveTexureImages();
  };

  const handleVisualDragStart = (e) => {
    const drag = { key: String(Math.random()) };
    if (window.getSelection().containsNode(e.target, true)) drag.range = writeSelectionWithControls(e.dataTransfer, e.currentTarget);
    visualDrag.current = drag;
    e.dataTransfer.setData(DRAG_TYPE, drag.key);
  };

  // The browser moves content within the page. It would also insert markup from another page as it is, and load the
  // images in it, so that goes through the same steps as a paste. So does a selection whose controls it would lose.
  const dropHtml = (e) => {
    const drag = visualDrag.current;
    const own = drag && e.dataTransfer.getData(DRAG_TYPE) === drag.key;
    if (!e.dataTransfer.getData('text/html') || (own && !drag.range) || e.target.matches?.('textarea,input,select')) return;
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    const at = document.caretPositionFromPoint?.(x, y);
    const range = at ? new Range() : document.caretRangeFromPoint?.(x, y);
    if (!range) return;
    if (at) range.setStart(at.offsetNode, at.offset);
    if (own) {
      if (drag.range.isPointInRange(range.startContainer, range.startOffset)) return;
      if (!e.altKey && !e.ctrlKey) drag.range.deleteContents();
    }
    visualEditorRef.current.focus();
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    handleVisualPaste(e, e.dataTransfer);
  };

  const handleVisualDragOver = (e) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (types.includes('Files')) e.preventDefault();
  };

  const handleVisualDrop = async (e) => {
    try {
      const files = e.dataTransfer?.files;
      const isImage = (f) => String(f.type || '').startsWith('image/');
      // A project imports other files that come along, and the images with them.
      if (!files?.length || (projectFile ? !Array.from(files).every(isImage) : !Array.from(files).some(isImage))) {
        dropHtml(e);
        return;
      }
      e.preventDefault();
      await insertTexureImagesFromFiles(files);
    } catch (err) {
      console.warn('Drop handling failed', err);
    }
  };

  // --- EDITOR HANDLERS ---
  
  useEffect(() => {
    const editor = visualEditorRef.current;
    if (!editor) return;

    const handleClick = (e) => {
      const tikz = e.target.closest('.texure-tikz');
      if (tikz) {
        tikz.querySelector('input')?.focus();
        openDiagram(tikz);
        return;
      }
      const remote = e.target.closest(REMOTE_IMAGE);
      if (remote) {
        clearImageSelection();
        loadRemoteImage(remote);
        return;
      }
      if (e.target.matches('input.texure-footnote')) {
        const note = readFootnote(e.target.dataset.texureLatex || '');
        if (note) setFootnote({ ...note, marker: e.target });
        return;
      }
      const mathEl = e.target.closest('.math-inline, .math-block');
      if (mathEl) {
        clearImageSelection();
        setIsMathActive(true);
        const existingInput = mathEl.querySelector('textarea, input');
        if (!existingInput) {
            editMathElement(mathEl);
        } else {
            setActiveMathInput(existingInput);
            focusMathInput(existingInput);
        }
      } else {
        const imgEl = e.target.closest('img');
        if (imgEl && editor.contains(imgEl)) {
          setIsMathActive(false);
          setActiveMathInput(null);
          selectImage(imgEl);
          updateImageOverlay();
          return;
        }
        clearImageSelection();
        setIsMathActive(false);
        setActiveMathInput(null);
      }
    };

    const handlePointerDown = (e) => {
      const mathEl = e.target.closest('.math-inline, .math-block');
      if (mathEl || e.target.closest('.texure-tikz')) return;
      const imgEl = e.target.closest('img');
      if (!imgEl || !editor.contains(imgEl)) return;
      selectImage(imgEl);
      updateImageOverlay();

      // Only begin dragging if the pointer actually moves (so a click doesn't "commit" and lose selection).
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const pointerId = e.pointerId;
      // Cancel any previous pending drag listener.
      pendingImageDragCleanupRef.current?.();
      const pending = { startClientX, startClientY, pointerId, startEvent: e };

      const onMove = (ev) => {
        if (ev.pointerId !== pending.pointerId) return;
        const dx = ev.clientX - pending.startClientX;
        const dy = ev.clientY - pending.startClientY;
        if (Math.hypot(dx, dy) < 3) return;
        const startEvent = pending.startEvent;
        cleanup();
        startImageTransform('move', startEvent);
      };

      const onUp = (ev) => {
        if (ev.pointerId !== pending.pointerId) return;
        cleanup();
        updateImageOverlay();
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (pendingImageDragCleanupRef.current === cleanup) pendingImageDragCleanupRef.current = null;
      };
      pendingImageDragCleanupRef.current = cleanup;

      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp, { passive: false });
    };

    editor.addEventListener('click', handleClick);
    editor.addEventListener('pointerdown', handlePointerDown);
    return () => {
      pendingImageDragCleanupRef.current?.();
      editor.removeEventListener('click', handleClick);
      editor.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [activeTab, splitPreviewMode]);

	  const editMathElement = (el) => {
	        const isBlock = el.classList.contains('math-block');
        const { preamble, body } = splitLatexDocument(latexCodeRef.current);
        const siunitx = siunitxPreviewMode(preamble, body) === 'default';
	        const latex = decodeURIComponent(el.getAttribute('data-latex') || "");
	        
	        const multiline = isBlock || (el.hasAttribute('data-texure-math-delimiter') && /[\r\n]/.test(latex));
	        const input = document.createElement(multiline ? 'textarea' : 'input');
	        input.value = latex;
	        const initialValue = input.value;
	        input.placeholder = 'click me to edit the equation';
	        input.className = isBlock 
	          ? "w-full p-2 border-2 border-blue-500 rounded bg-slate-50 font-mono text-sm shadow-inner" 
	          : "px-2 border-2 border-blue-500 rounded bg-slate-50 font-mono text-sm inline-block shadow-inner mx-1";
        
        if (isBlock) { input.style.minHeight = "40px"; } 
        else { 
          input.style.minWidth = "120px";
          input.style.width = Math.max(latex.length * 12, 160) + "px";
        }
    
        input.onclick = (e) => e.stopPropagation();
      // Live preview controls
      let destroyPreview = null;
      let updatePreview = null;
      const createPreview = () => {
        const div = document.createElement('div');
        div.style.position = 'fixed';
        div.style.zIndex = '9999';
        div.style.pointerEvents = 'none';
        div.style.background = 'white';
        div.style.border = '1px solid rgb(226 232 240)';
        div.style.boxShadow = '0 4px 16px rgba(0,0,0,0.08)';
        div.style.borderRadius = '8px';
        div.style.padding = isBlock ? '10px 12px' : '6px 8px';
        div.style.maxWidth = '80vw';

        const renderContent = () => {
          let html = '';
          try {
            const val = input.value || (isBlock ? '\\quad' : '\\,');
            html = katex.renderToString(siunitx ? siunitxMathTex(val) ?? val : val, { displayMode: isBlock, throwOnError: false, trust: false });
          } catch (err) {
            html = '<span style="color:#dc2626">Error</span>';
          }
          div.innerHTML = html;
        };

        const position = () => {
          const r = input.getBoundingClientRect();
          const gap = 8;
          const top = Math.max(8, r.top - (div.offsetHeight || 0) - gap);
          const left = Math.max(8, Math.min(window.innerWidth - 8 - (div.offsetWidth || 0), r.left));
          div.style.top = `${top}px`;
          div.style.left = `${left}px`;
        };

        updatePreview = () => { renderContent(); position(); };
        renderContent();
        document.body.appendChild(div);
        requestAnimationFrame(position);

        const onScroll = () => position();
        const onResize = () => position();
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onResize);

        destroyPreview = () => {
          window.removeEventListener('scroll', onScroll, true);
          window.removeEventListener('resize', onResize);
          if (div && div.parentNode) div.parentNode.removeChild(div);
          updatePreview = null;
        };
      };

      input.oninput = () => {
        if (!isBlock) {
          input.style.width = Math.max(input.value.length * 12, 160) + "px";
          input.setAttribute('value', input.value);
        } else {
          input.textContent = input.value;
        }
        el.setAttribute('data-latex', encodeURIComponent(input.value));
        handleVisualInput();
        if (updatePreview) updatePreview();
      };
        
        let committed = false;
        const commit = () => {
            if (committed) return;
            committed = true;
            const newLatex = input.value === initialValue ? latex : input.value;
            let rendered = "";
            try {
                rendered = katex.renderToString(siunitx ? siunitxMathTex(newLatex) ?? newLatex : newLatex, { displayMode: isBlock, throwOnError: false, trust: false });
            } catch(err) { rendered = `<span class="text-red-500">Err</span>`; }
            
            el.setAttribute('data-latex', encodeURIComponent(newLatex));
            el.innerHTML = rendered;
            handleVisualInput();
            setActiveMathInput(null);
            setIsMathActive(false);
        if (destroyPreview) destroyPreview();
        };
    
        input.onblur = (e) => {
          // The palette group selector is part of equation editing, not a commit.
          const palette = e.relatedTarget?.closest?.('[data-texure-math-palette]');
          if (palette) {
            const leave = (event) => {
              if (palette.contains(event.relatedTarget)) return;
              palette.removeEventListener('focusout', leave);
              if (event.relatedTarget !== input && input.isConnected) commit();
            };
            palette.addEventListener('focusout', leave);
            return;
          }
          commit();
        };
        const atControlWordEnd = () => {
          const mark = mathControlWordEndRef.current;
          return !!mark && mark.input === input && mark.value === input.value &&
            input.selectionStart === mark.pos && input.selectionEnd === mark.pos;
        };
        input.addEventListener('beforeinput', (e) => {
          const separate = e.inputType === 'insertText' && !e.isComposing &&
            /^[A-Za-z]/.test(e.data || '') && atControlWordEnd();
          mathControlWordEndRef.current = null;
          if (!separate) return;
          e.preventDefault();
          let inserted = false;
          try { inserted = document.execCommand('insertText', false, ` ${e.data}`); } catch { /* ignore */ }
          if (!inserted) input.setRangeText(` ${e.data}`, input.selectionStart, input.selectionEnd, 'end');
          if (!inserted) input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const forgetControlWordEnd = () => {
          if (mathControlWordEndRef.current?.input === input) mathControlWordEndRef.current = null;
        };
        input.addEventListener('pointerdown', forgetControlWordEnd);
        input.addEventListener('blur', forgetControlWordEnd);
        const finishAtWidget = (before = false) => {
          commit();
          const root = visualEditorRef.current;
          if (!root?.contains(el)) return;
          root.focus();
          const caret = document.createRange();
          if (before) caret.setStartBefore(el);
          else caret.setStartAfter(el);
          caret.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(caret);
          saveEditorSelection();
        };
        input.onkeydown = (e) => {
            if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) forgetControlWordEnd();
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault();
                e.stopPropagation();
                finishAtWidget(e.shiftKey);
            }
        };
    
        el.innerHTML = '';
        el.appendChild(input);

	        // Optional confirm checkmark button next to input
	        const confirmBtn = document.createElement('button');
	        confirmBtn.type = 'button';
	        confirmBtn.title = 'Confirm equation';
	        confirmBtn.className = isBlock
	          ? 'mt-2 inline-flex items-center gap-1 px-2 py-1 text-xs rounded bg-blue-600 text-white hover:bg-blue-700'
	          : 'ml-1 inline-flex items-center justify-center w-6 h-6 text-xs rounded bg-blue-600 text-white hover:bg-blue-700';
	        confirmBtn.textContent = '✓';
	        confirmBtn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
	        confirmBtn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); finishAtWidget(); };
	        el.appendChild(confirmBtn);

        // Create floating live preview hovering above
        createPreview();

	        focusMathInput(input);
	        setActiveMathInput(input);
	        if (updatePreview) updatePreview();
	  };

  const focusActiveMathInput = () => {
    if (activeMathInput?.isConnected) activeMathInput.focus();
  };

  const insertMathSymbol = (cmd) => {
    if (activeMathInput) {
        const start = activeMathInput.selectionStart;
        const end = activeMathInput.selectionEnd;
        const val = activeMathInput.value;
        // TeX reads a control word up to the last letter, so \pi before m
        // would become the unknown \pim.
        const isControlWord = /\\[A-Za-z]+$/.test(cmd);
        const text = isControlWord && /^[A-Za-z]/.test(val.substring(end)) ? `${cmd} ` : cmd;
        const newVal = val.substring(0, start) + text + val.substring(end);

        activeMathInput.focus();
        activeMathInput.setSelectionRange(start, end);
        let inserted = false;
        // execCommand keeps the insert on the input's native undo stack.
        try { inserted = document.execCommand('insertText', false, text); } catch { /* ignore */ }
        const assigned = !inserted || activeMathInput.value !== newVal;
        if (assigned) activeMathInput.value = newVal;

        // SMART CURSOR POSITIONING
        // If the command contains {}, place cursor inside the first brace.
        // e.g. \frac{}{} -> place cursor between first {}
        const firstBraceIndex = cmd.indexOf("{}");
        if (firstBraceIndex !== -1) {
             // Position is start + offset + 1 (to be inside the brace)
             activeMathInput.selectionStart = activeMathInput.selectionEnd = start + firstBraceIndex + 1;
        } else {
             // Default: end of inserted string
             activeMathInput.selectionStart = activeMathInput.selectionEnd = start + text.length;
        }
        mathControlWordEndRef.current = isControlWord && text === cmd
          ? { input: activeMathInput, pos: start + text.length, value: activeMathInput.value }
          : null;

        if (assigned) activeMathInput.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
        insertMathElement(false, cmd);
    }
  };

  const openFootnote = () => {
    if (!ensureVisualEditorSelection()) return;
    const range = window.getSelection().getRangeAt(0).cloneRange();
    setFootnote({ ...readFootnote('\\footnote{}'), range });
  };

  const saveFootnote = (command) => {
    const { marker, range } = footnote;
    const root = visualEditorRef.current;
    setFootnote(null);
    if (!root?.contains(marker || range.commonAncestorContainer)) return;
    breakVisualHistoryGroup();
    if (marker) {
      marker.dataset.texureLatex = command;
    } else {
      root.focus();
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      insertHtmlAtSelection(buildFootnoteHtml(command));
    }
    handleVisualInput();
  };

  const insertMathElement = (isBlock, initialContent = '') => {
    const id = "math-temp-" + Date.now();
    const tag = isBlock ? 'div' : 'span';
    const cls = isBlock ? 'math-block not-prose my-4 text-center cursor-pointer hover:bg-blue-50 transition-colors rounded py-2' : 'math-inline not-prose px-1 cursor-pointer hover:bg-blue-50 transition-colors rounded';
    const content = escapeHtml(initialContent || 'click me to edit the equation');
    
    const html = `<${tag} data-texure-temp-id="${id}" class="${cls}" contenteditable="false" data-latex="${encodeURIComponent(initialContent)}">${content}</${tag}>${isBlock ? '<p><br></p>' : '&nbsp;'}`;
    execCmd("insertHTML", html);

    setTimeout(() => {
        const el = visualEditorRef.current?.querySelector(`[data-texure-temp-id="${id}"]`);
        if (el) {
            el.removeAttribute('data-texure-temp-id');
            el.click(); 
        }
    }, 10);
  };

  // Standard Inserts
  const openCodeInsert = (mode) => {
    saveEditorSelection();
    const selected = window.getSelection?.()?.toString?.() || '';
    if (mode === 'block') {
      restoreEditorSelection();
      const id = "code-temp-" + Date.now();
      const block = buildCodeBlockHtml('text', selected, [], id) + '<p><br></p>';
      execCmd('insertHTML', block);
      setTimeout(() => {
        const el = visualEditorRef.current?.querySelector(`[data-texure-temp-id="${id}"]`);
        if (!el) return;
        el.removeAttribute('data-texure-temp-id');
        const textarea = el.querySelector('textarea');
        if (textarea) {
          textarea.focus();
          textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
        }
        syncVisualWithoutHistory(textarea || el);
      }, 10);
      return;
    }

    // Inline code (Cmd/Ctrl+E): behaves like a mark (no empty placeholder).
    restoreEditorSelection();
    toggleInlineCodeMark();
  };

  const insertBreak = (kind) => {
    const range = pageRange();
    const section = columnSection(range);
    // As in Word, typing after a break starts a line of its own there.
    const line = (range?.startContainer.nodeType === 1 ? range.startContainer : range?.startContainer.parentElement)?.closest('li') ? '' : '<p><br></p>';
    saveEditorSelection();
    restoreEditorSelection();
    if (kind === 'column' && section) {
      execCmd('insertHTML', '<div class="texure-column-break" contenteditable="false" aria-label="Column break"></div>' + line);
      return;
    }
    // In a two-column document, \newpage only ends the column.
    const cmd = kind === 'clear' || (kind === 'page' && pageLayout?.columns === 2 && !section) ? '\\clearpage' : '\\newpage';
    execCmd(
      'insertHTML',
      `<div class="my-6 border-t border-dashed border-slate-400 text-[10px] text-slate-500 text-center" contenteditable="false" data-texure-latex="${cmd}" title="${cmd}">${cmd}</div>` + line
    );
  };

  const insertLink = () => {
    const url = prompt("Enter link URL:", "https://");
    if (url) execCmd("createLink", url);
  };

  const pickLocalFiles = ({ accept = '', multiple = false } = {}) => {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = multiple;
      input.onchange = () => resolve(Array.from(input.files || []));
      input.oncancel = () => resolve([]);
      input.click();
    });
  };

  const insertImage = async () => {
    saveEditorSelection();
    setImageImportOpen(true);
  };

  const formatBrowserCompileError = (e) => {
    const message = String(e?.message || e || 'Browser compilation failed.');
    return e?.log ? `${message}\n\n${e.log}` : message;
  };

  // Every browser compile (export, preview, log) goes through here. Jobs run one at a time, so the last one to
  // finish is the newest; status is only shown when it still matches the editor source.
  const compileInBrowserAndRecord = async (source, { shouldRun } = {}) => {
    const isCurrentSource = () =>
      compilerModeRef.current === 'wasm' && source === normalizeLatexForPdf(latexCodeRef.current);
    const record = (ok, log, summary) => {
      lastBrowserCompileRef.current = { source, ok, log };
      if (!isCurrentSource()) return;
      setCompileStatus(ok ? 'success' : 'error');
      setCompileSummary(summary);
      setLogSource({ original: latexCodeRef.current, compiled: source, mode: 'wasm' });
      setLogText(log);
    };
    try {
      // Inserted images are stored in the browser. The compiler gets them as files beside the document.
      const input = source.includes('texure-image:')
        ? await (await import('./features/sharing/sharedProject')).documentProject('document', source) : source;
      const { pdf, log } = await compileLatexInBrowser(input, {
        shouldRun,
        onProgress: (p) => {
          if (!isCurrentSource()) return;
          setCompileStatus('checking');
          setCompileSummary(describeBrowserProgress(p));
        },
      });
      const text = log || 'Compiled successfully.';
      record(true, text, 'Compiled successfully');
      return { blob: pdf, log: text };
    } catch (e) {
      if (e?.reason === 'superseded') throw e;
      const text = formatBrowserCompileError(e);
      record(false, text, summarizeLatexLog(e?.log || '') || 'Compilation failed');
      const err = new Error(text);
      err.reason = e?.reason;
      throw err;
    }
  };

  const compileForDiagnostics = async (code, currentId) => {
    if (compilerMode === 'wasm') {
      try {
        await compileInBrowserAndRecord(normalizeLatexForPdf(code), {
          shouldRun: () => currentId === lintReqId.current,
        });
      } catch { /* outcome already recorded in the log */ }
      return;
    }

    const recordLog = (text) => {
      setLogSource({ original: code, compiled: code, mode: compilerMode });
      setLogText(text);
    };
    if (!ENABLE_RTEX) {
      setCompileStatus('idle');
      setCompileSummary('Diagnostics unavailable');
      recordLog('Compiler diagnostics are disabled or unavailable.\n\nTo enable diagnostics, you can:\n1. Choose "In-Browser WASM" in File -> Settings, then click Show logs to compile in your browser.\n2. Start the development server with VITE_ENABLE_RTEX=true in the environment.');
      return;
    }
    try {
      const r = await fetchWithTimeout('/api/rtex/api/v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, format: 'pdf' })
      }, 12000);
      const data = await readJSONSafe(r);
      if (currentId !== lintReqId.current) return; // stale response

      if (r.ok && data?.status === 'success') {
        setCompileStatus('success');
        setCompileSummary('Compiled successfully');
        recordLog(data.log || 'Compiled successfully. No errors reported by the compiler.');
      } else {
        setCompileStatus('error');
        const log = data?.log || data?.error || data?.message || (typeof data === 'string' ? data : '') || 'Compiler did not return details.';
        const summary = summarizeLatexLog(log) || 'Compilation failed';
        setCompileSummary(summary);
        recordLog(log || 'Unknown error.');
      }
    } catch (e) {
      if (currentId !== lintReqId.current) return;
      setCompileStatus('error');
      setCompileSummary('Failed to contact compiler');
      recordLog(`Failed to retrieve compiler log.\n\n${String(e)}`);
    }
  };

  // Debounced background diagnostics whenever LaTeX changes. The browser compiler is excluded:
  // its first use is a large download, so it only runs when the user exports, previews or opens Logs.
  useEffect(() => {
    if (lintTimer.current) clearTimeout(lintTimer.current);
    if (compilerMode === 'wasm') {
      ++lintReqId.current;
      const last = lastBrowserCompileRef.current;
      if (!last || last.source !== normalizeLatexForPdf(latexCode)) {
        setCompileStatus('idle');
        setCompileSummary('');
      }
      return undefined;
    }
    lintTimer.current = setTimeout(() => {
      const id = ++lintReqId.current;
      setCompileStatus('checking');
      setCompileSummary('Checking…');
      compileForDiagnostics(latexCode, id);
    }, 900); // debounce ~0.9s

    return () => {
      if (lintTimer.current) clearTimeout(lintTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latexCode, compilerMode]);

  const showCompileLog = async () => {
    setLogOpen(true);
    if (compilerMode === 'wasm') {
      const last = lastBrowserCompileRef.current;
      if (last && last.source === normalizeLatexForPdf(latexCode)) {
        setLogSource({ original: latexCode, compiled: last.source, mode: 'wasm' });
        setLogText(last.log);
        return;
      }
      setLogLoading(true);
      const id = ++lintReqId.current;
      await compileForDiagnostics(latexCode, id);
      setLogLoading(false);
      return;
    }
    // If we already have a log from background checking, don't recompile.
    if (!logText || logSource?.original !== latexCode || logSource?.mode !== compilerMode) {
      setLogLoading(true);
      const id = ++lintReqId.current;
      await compileForDiagnostics(latexCode, id);
      setLogLoading(false);
    }
  };

  const openFile = () => runDocumentAction(async () => {
    try {
      let handle = null;
      let file;
      if (!isOpenFilePickerSupported()) {
        const files = await pickLocalFiles({ accept: '.tex,.txt,text/plain', multiple: false });
        file = files?.[0];
      } else {
        handle = await pickTexFile();
        if (handle) file = await handle.getFile();
      }
      if (!file) return;
      const next = { name: documentName(file.name) || DEFAULT_NAME, source: await file.text() };
      const apply = () => {
        applyDocument(next);
        setActiveFileHandle(handle);
        setActiveFilePath(file.name);
      };
      if (documents.workspace && !documents.problem) {
        await documents.switchDocument(next, apply);
      } else if (window.confirm('Browser recovery is unavailable. Replace the current document?')) {
        apply();
      }
    } catch (e) {
      if (e?.name === 'AbortError') return;
      console.warn('Open file failed', e);
      alert(`Open file failed.\n\n${String(e?.message || e)}`);
    }
  });

  const saveCurrentFile = async () => {
    if (!activeFileHandle) {
      try {
        downloadDocument({ name: docName, source: latexCode });
        documents.markExported({ name: docName, source: latexCode });
      } catch (e) {
        alert(`Save is unavailable in this browser/context.\n\n${String(e?.message || e)}`);
      }
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      await writeFileText(activeFileHandle, latexCode);
      documents.markExported({ name: docName, source: latexCode });
    } catch (e) {
      console.warn('Save failed', e);
      alert(`Save failed.\n\n${String(e?.message || e)}`);
    } finally {
      setSaving(false);
    }
  };

  const isPdfPreviewVisible =
    ENABLE_PDF_VIEW && (activeTab === 'pdf' || (activeTab === 'both' && splitPreviewMode === 'pdf'));

  // Single compile path shared by export, PDF preview and the log for every compiler mode.
  const compileLatexToPdf = async (latex, { timeoutMs = 25000, shouldRun } = {}) => {
    const code = String(latex || '');

    if (compilerMode === 'wasm') {
      return compileInBrowserAndRecord(code, { shouldRun });
    }

    // Attempt 1: latexonline.cc via proxy
    let latexonlineLog = '';
    try {
      const res = await fetchWithTimeout(
        `/api/latexonline/compile?text=${encodeURIComponent(code)}`,
        { method: 'GET' },
        timeoutMs
      );
      if (res.ok && res.headers.get('content-type')?.includes('pdf')) {
        const blob = await res.blob();
        if (blob && blob.size > 0) return { blob, log: '' };
      }
      latexonlineLog = await res.text().catch(() => '');
    } catch (e) {
      latexonlineLog = String(e?.message || e || '');
    }

    // Attempt 2: rtex.probably.rocks via proxy (only if enabled)
    if (!ENABLE_RTEX) {
      throw new Error(
        latexonlineLog ||
          'latexonline.cc failed and fallback compiler (RTeX) is disabled. You can choose the in-browser compiler in File -> Settings, or enable VITE_ENABLE_RTEX.'
      );
    }

    const r = await fetchWithTimeout(
      '/api/rtex/api/v2',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, format: 'pdf' }),
      },
      timeoutMs
    );
    const data = await readJSONSafe(r);
    if (data?.status === 'success' && data?.result) {
      return { blob: base64ToPdfBlob(data.result), log: data?.log || '' };
    }
    const log = data?.log || data?.error || data?.message || 'Unknown compilation error';
    throw new Error(log);
  };

  const refreshPdfPreview = async ({ force = false } = {}) => {
    if (!isPdfPreviewVisible) return;
    const exportLatex = normalizeLatexForPdf(latexCode);
    if (!force && exportLatex === pdfLastCodeRef.current && pdfUrl) return;

    const reqId = ++pdfReqIdRef.current;
    setPdfStatus('compiling');
    setPdfError('');
    try {
      const { blob } = await compileLatexToPdf(exportLatex, { shouldRun: () => reqId === pdfReqIdRef.current });
      if (reqId !== pdfReqIdRef.current) return;
      if (!blob || blob.size <= 0) throw new Error('Compiler returned an empty PDF.');
      const nextUrl = URL.createObjectURL(blob);
      setPdfUrl(nextUrl);
      pdfLastCodeRef.current = exportLatex;
      setPdfStatus('success');
    } catch (e) {
      if (reqId !== pdfReqIdRef.current || e?.reason === 'superseded') return;
      // A PDF from older source must not stay on screen next to an error for the current source.
      setPdfUrl('');
      pdfLastCodeRef.current = '';
      setPdfStatus('error');
      setPdfError(String(e?.message || e || 'PDF compilation failed.'));
    }
  };

  useEffect(() => {
    if (!isPdfPreviewVisible) return;
    if (!pdfAutoRefresh) return;
    if (pdfDebounceRef.current) clearTimeout(pdfDebounceRef.current);
    pdfDebounceRef.current = setTimeout(() => {
      refreshPdfPreview({ force: false });
    }, 1200);
    return () => {
      if (pdfDebounceRef.current) clearTimeout(pdfDebounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latexCode, isPdfPreviewVisible, pdfAutoRefresh]);

  useEffect(() => {
    // A preview compiled by the previous compiler must not be presented as this compiler's output.
    ++pdfReqIdRef.current;
    setPdfUrl('');
    pdfLastCodeRef.current = '';
    setPdfStatus('idle');
    setPdfError('');
  }, [compilerMode]);

  useEffect(() => {
    if (!isPdfPreviewVisible) return;
    refreshPdfPreview({ force: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPdfPreviewVisible]);

  const clampSplitPct = (pct) => {
    const n = Number(pct);
    if (!Number.isFinite(n)) return 50;
    return Math.max(15, Math.min(85, n));
  };

  const updateSplitFromClientX = (clientX) => {
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = splitLastRectRef.current || container.getBoundingClientRect();
    if (!rect || !rect.width) return;
    const next = clampSplitPct(((clientX - rect.left) / rect.width) * 100);
    setSplitPct(next);
    try { localStorage.setItem('texure.splitPct', String(next)); } catch { /* ignore */ }
  };

  const startSplitDrag = (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const container = splitContainerRef.current;
    if (!container) return;
    splitDraggingRef.current = true;
    splitLastRectRef.current = container.getBoundingClientRect();
    updateSplitFromClientX(e.clientX);
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    try { document.documentElement.style.cursor = 'col-resize'; } catch { /* ignore */ }
  };

  const moveSplitDrag = (e) => {
    if (!splitDraggingRef.current) return;
    e.preventDefault();
    updateSplitFromClientX(e.clientX);
  };

  const endSplitDrag = (e) => {
    if (!splitDraggingRef.current) return;
    e?.preventDefault?.();
    splitDraggingRef.current = false;
    splitLastRectRef.current = null;
    try { document.documentElement.style.cursor = ''; } catch { /* ignore */ }
  };

  // Export LaTeX through the selected compiler.
  const exportAsPDF = async () => {
    if (exporting) return;
    setExporting(true);

    const exportLatex = normalizeLatexForPdf(latexCode);

    const filename = downloadName(docName, 'pdf');

    const triggerDownload = (blob) => {
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      a.remove();
    };

    try {
      const { blob } = await compileLatexToPdf(exportLatex, { timeoutMs: 20000 });
      if (!blob || blob.size <= 0) throw new Error('Compiler did not return a PDF.');
      triggerDownload(blob);
    } catch (e) {
      console.error('PDF export failed', e);
      if (compilerMode !== 'wasm') {
        setCompileStatus('error');
        setCompileSummary(summarizeLatexLog(String(e?.message || '')) || 'Compilation failed');
        setLogSource({ original: latexCode, compiled: exportLatex, mode: compilerMode });
        setLogText(String(e?.message || e || 'PDF export failed.'));
      }
      setLogOpen(true);
      alert('Export failed. Check the logs for details.');
    } finally {
      setExporting(false);
    }
  };

  const viewToggle = (
    <div role="group" aria-label="Editor view" className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
      {[
        { key: 'latex', label: 'Source' },
        { key: 'both', label: 'Split' },
        { key: 'visual', label: 'Visual' },
        ...(ENABLE_PDF_VIEW ? [{ key: 'pdf', label: 'PDF' }] : []),
      ].map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={activeTab === key}
          onClick={() => setActiveTab(key)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
            activeTab === key ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const findButton = (
    <button ref={sourceToolsTrigger} type="button" aria-label="Find and outline" title="Find and outline"
      disabled={documentBusy} aria-expanded={sourceToolsOpen && (activeTab === 'latex' || activeTab === 'both')}
      onClick={() => {
        if (sourceToolsOpen && (activeTab === 'latex' || activeTab === 'both')) closeSourceTools();
        else { showSource(); setSourceToolsOpen(true); }
      }}
      className={headerIcon}>
      <Search size={19} aria-hidden="true" />
    </button>
  );

  return (
    <React.Fragment>
    {diagram && <TikzDialog raw={diagram.raw} onChange={changeDiagram} onClose={() => {
      setDiagram(null);
      requestAnimationFrame(() => diagram.marker.querySelector('input')?.focus());
    }} onCode={() => {
      setDiagram(null);
      navigateToSource({ start: diagram.start, end: diagram.start + diagram.raw.length });
    }} onHistory={direction => {
      const root = visualEditorRef.current;
      const index = Array.from(root.querySelectorAll('.texure-tikz')).indexOf(diagram.marker);
      if (runVisualHistory(direction)) {
        setDiagram(null);
        const restored = root.querySelectorAll('.texure-tikz')[index];
        if (restored) openDiagram(restored);
      }
    }} />}
    {footnote && <FootnoteDialog note={footnote} onSave={saveFootnote} onCancel={() => setFootnote(null)} />}
    {historyOpen && <HistoryDialog draft={documents.workspace?.draft} versions={documents.workspace?.versions || []} current={{ name: docName, source: latexCode }} busy={documentBusy || documents.pending} problem={documents.problem}
      onClose={() => { setHistoryOpen(false); documents.clearProblem(); }} onSave={() => runDocumentAction(documents.snapshot)}
      onRestore={(version) => runDocumentAction(async () => {
        if (await documents.restore(version, applyDocument)) setHistoryOpen(false);
      })} />}
    <div className={'flex flex-col bg-slate-50 font-sans text-slate-800 ' + (projectFile ? 'min-h-0 flex-1' : 'h-screen')} onKeyDown={event => {
      if (!documentBusy && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        showSource();
        setSourceToolsOpen(true);
        document.getElementById('source-find-query')?.focus();
      }
    }}>
      {/* The project workspace has one header for all its files. */}
      {projectFile?.header?.view && createPortal(viewToggle, projectFile.header.view)}
      {projectFile?.header?.actions && createPortal(findButton, projectFile.header.actions)}
      {documents && <WorkspaceHeader
        title={<>
          <DocumentTitle disabled={documentBusy} name={docName} renaming={renaming} setRenaming={setRenaming} onRename={(name) => {
            setDocName(name);
            setActiveFileHandle(null);
            setActiveFilePath('');
          }} />
          {saving && <span className="text-[11px] text-slate-500">Saving…</span>}
        </>}
        problem={documents.problem}
        status={!documents.workspace?.enabled ? 'Autosave off' : documents.dirty ? 'Unsaved changes'
          : documents.workspace?.draft && !documents.pending ? 'Autosaved on this browser' : 'Autosave on this browser'}
        progress={exporting && (compilerMode === 'wasm' && compileStatus === 'checking' ? compileSummary : 'Exporting PDF…')}
        fileMenuRef={fileMenuTrigger}
        fileItems={[
          { key: 'open', label: 'Open…', hint: 'Open a .tex/.txt file', icon: <FileUp size={14} />, disabled: documentBusy, onSelect: openFile },
          {
            key: 'save', label: saving ? 'Saving…' : 'Save', icon: <Save size={14} />, disabled: saving, onSelect: saveCurrentFile,
            hint: activeFileHandle ? (activeFilePath ? `Save ${activeFilePath}` : 'Save current file') : 'Download as .tex',
          },
          { key: 'to-export', separator: true },
          {
            key: 'export-pdf', label: exporting ? 'Exporting…' : 'Export PDF', hint: 'Compile LaTeX and download PDF',
            icon: <Download size={14} />, disabled: exporting, onSelect: exportAsPDF,
          },
          {
            key: 'export-html', label: 'Export accessible HTML', icon: <FileCode2 size={14} />, disabled: documentBusy,
            onSelect: () => runDocumentAction(async () => {
              try {
                const source = await accessibleHtml(latexCodeRef.current, docName);
                downloadDocument({ name: docName, source }, 'html', 'text/html');
              } catch (error) {
                alert('HTML export failed. ' + error.message);
              }
            }),
          },
          { key: 'to-project', separator: true },
          {
            key: 'project', label: 'Project mode', hint: 'Open the workspace with a file sidebar in a new tab',
            icon: <FolderOpen size={14} />, onSelect: () => window.open('?mode=project', '_blank', 'noopener'),
          },
          {
            key: 'bibliography', label: 'Project bibliography', hint: 'Manage citations in the project workspace',
            icon: <BookMarked size={14} />, onSelect: () => window.open('?mode=project&bibliography=1', '_blank', 'noopener'),
          },
          { key: 'to-settings', separator: true },
          {
            key: 'settings', label: 'Settings…', icon: <Settings size={14} />,
            onSelect: () => {
              fileMenuTrigger.current?.focus();
              setSettingsOpen(true);
            },
          },
        ]}
        view={<>
          {viewToggle}
          {activeTab === 'both' && ENABLE_PDF_VIEW && (
            <div className="hidden sm:flex items-center gap-1 bg-slate-100 p-1 rounded-lg" aria-label="Preview mode">
              {[
                { key: 'visual', label: 'Visual' },
                ...(ENABLE_PDF_VIEW ? [{ key: 'pdf', label: 'PDF' }] : []),
              ].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setSplitPreviewMode(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                    splitPreviewMode === key ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </>}
        actions={<>
          {findButton}
          {SHOW_STATUS_BUTTON && (
            <button
              onClick={showCompileLog}
              className="hidden md:flex items-center gap-2 px-2.5 py-1 bg-slate-50 text-slate-700 rounded-md hover:bg-slate-100 transition-colors text-xs font-medium border border-slate-200"
              title={
                compileStatus === 'error'
                  ? compileSummary || 'Compiler error'
                  : compileStatus === 'checking'
                    ? 'Checking…'
                    : compileSummary || 'Show LaTeX compiler log'
              }
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  compileStatus === 'checking'
                    ? 'bg-amber-400 animate-pulse'
                    : compileStatus === 'error'
                      ? 'bg-red-500'
                      : compileStatus === 'success'
                        ? 'bg-emerald-500'
                        : 'bg-slate-300'
                }`}
              />
              Status
            </button>
          )}
          {ENABLE_SHARING && <ShareButton label="Share document" disabled={documentBusy} getProject={async () => {
            const { documentProject } = await import('./features/sharing/sharedProject');
            return documentProject(docName, latexCode);
          }} />}
          <button type="button" aria-label="Version history" title="Version history" disabled={!documents.workspace || documentBusy}
            onClick={() => setHistoryOpen(true)} className={headerIcon}>
            <History size={19} aria-hidden="true" />
          </button>
        </>} />}

      {/* Main Content */}
      <div ref={splitContainerRef} inert={documentBusy ? '' : undefined} className="flex flex-1 overflow-hidden relative">
        
        {/* LEFT: LaTeX */}
        {(activeTab === 'latex' || activeTab === 'both') && (
          <div
            ref={sourcePaneRef}
            className={`source-pane flex flex-col border-r border-slate-200 bg-slate-900 ${activeTab === 'both' ? 'flex-shrink-0 min-w-0' : 'w-full'}`}
            style={activeTab === 'both' ? { flexBasis: `${splitPct}%` } : undefined}
          >
            <div className="flex items-center justify-between px-4 py-1.5 bg-slate-800 border-b border-slate-700 text-slate-400 text-[10px] uppercase tracking-wider font-semibold">
              <span className="flex items-center gap-2"><Code size={12}/> Source</span>
            </div>
            <LatexSourceEditor
              inputRef={sourceRef}
              value={latexCode}
              diagnostics={diagnosticItems}
              toolsOpen={sourceToolsOpen}
              onCloseTools={closeSourceTools}
              navigate={navigateToSource}
              selectionRequest={selectionRequest}
              onNavigated={() => setSelectionRequest(null)}
              onHistory={direction => runHistory(direction, 'source')}
              onChange={(source, inputType, caret) => {
                recordTyping(historyRef.current, source, inputType, caret);
                latexCodeRef.current = source;
                showHistoryEnds();
                setLatexCode(source);
              }}
            />
          </div>
        )}

        {/* SPLIT DIVIDER */}
        {activeTab === 'both' && (
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={startSplitDrag}
            onPointerMove={moveSplitDrag}
            onPointerUp={endSplitDrag}
            onPointerCancel={endSplitDrag}
            onLostPointerCapture={endSplitDrag}
            style={{ touchAction: 'none' }}
            className="group w-3 shrink-0 z-10 cursor-col-resize bg-slate-200 hover:bg-slate-300 active:bg-slate-400 transition-colors select-none flex items-center justify-center border-l border-r border-slate-300"
            title="Drag to resize panes"
            aria-label="Resize split panes"
          >
            <div className="h-14 w-5 rounded-md bg-slate-100/80 group-hover:bg-white shadow-sm border border-slate-300 flex items-center justify-center">
              <div className="flex flex-col gap-1">
                <div className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                <div className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                <div className="h-1.5 w-1.5 rounded-full bg-slate-500" />
              </div>
            </div>
          </div>
        )}

        {/* RIGHT: Visual */}
        {(activeTab === 'visual' || (activeTab === 'both' && splitPreviewMode === 'visual')) && (
          <div
            className={`flex flex-col bg-white ${activeTab === 'both' ? 'flex-1 min-w-0' : 'w-full'}`}
          >
            
            {/* Context Aware Toolbar */}
	            <RibbonToolbar
              ff={FEATURE_FLAGS}
              enableVisualTopbar={ENABLE_VISUAL_TOPBAR}
              isMathActive={isMathActive}
              isInlineCodeActive={isInlineCodeActive}
              selectionMarks={selectionMarks}
              selectionFont={selectionFont}
              katexLoaded
              zoom={visualZoom}
              onZoomChange={setVisualZoom}
              onInsertMathSymbol={insertMathSymbol}
              onFocusMathInput={focusActiveMathInput}
              showRuler={showRuler}
              onShowRulerChange={shown => {
                setShowRuler(shown);
                try { localStorage.setItem('texure.ruler', String(shown)); } catch { /* Applies to this visit only. */ }
              }}
              layoutPanel={<LayoutTab onHistory={runVisualHistory} page={pageLayout} paragraph={paragraph} columns={sectionColumns ?? pageLayout?.columns ?? 1}
                onPage={changePageLayout} onParagraph={changeParagraph} onColumns={changeColumns} onBreak={insertBreak}
                onPageSetup={() => setLayoutDialog('page')} onParagraphSettings={() => setLayoutDialog('paragraph')} />}
	              historyEnds={historyEnds}
              actions={{
	                execCmd,
	                insertLink,
	                insertImage,
	                applyFontSizePx: (px) => applyInlineStyleAtSelection({ fontSizePx: px }),
	                applyFontFamily: (family) => applyInlineStyleAtSelection({ fontFamily: family }),
	                insertMathElement,
	                insertInlineCode: () => openCodeInsert('inline'),
	                insertCodeBlock: () => openCodeInsert('block'),
                insertNewPage: () => insertBreak('page'),
                insertFootnote: openFootnote,
              }}
            />

            {layoutDialog === 'page' && pageLayout &&
              <PageSetupDialog page={pageLayout} onPage={changePageLayout} onClose={() => setLayoutDialog(null)} />}
            {layoutDialog === 'paragraph' && paragraph &&
              <ParagraphDialog paragraph={paragraph} onParagraph={changeParagraph} onClose={() => setLayoutDialog(null)} />}

            {/* Document Surface */}
            <div ref={visualScrollRef} className="flex-1 overflow-y-auto bg-slate-100 p-8">
              <div className="texure-page-stack" style={pageStyle(pageLayout, visualZoom)}>
                {showRuler && <>
                  <PageRuler page={pageLayout} paragraph={paragraph} onPage={changePageLayout} onParagraph={changeParagraph}
                    onHistory={runVisualHistory} onPageSetup={() => setLayoutDialog('page')} />
                  <VerticalRuler page={pageLayout} onPage={changePageLayout} onHistory={runVisualHistory} onPageSetup={() => setLayoutDialog('page')} />
                </>}
                <div
                  className="
                    latex-page outline-none
                    prose prose-slate max-w-none
                    prose-h1:text-3xl prose-h1:font-bold prose-h1:mt-6 prose-h1:mb-4
                    prose-h2:text-2xl prose-h2:font-semibold prose-h2:mt-5 prose-h2:mb-3
                    prose-h3:text-xl prose-h3:font-medium prose-h3:mt-4 prose-h3:mb-2
                    prose-p:my-2 prose-ul:my-2 prose-ol:my-2
                    prose-a:text-blue-600 prose-a:underline
                    prose-img:rounded-md
                    prose-pre:bg-slate-100 prose-pre:text-slate-800 prose-pre:border prose-pre:border-slate-200
                    latex-render-visual-editor
                  "
                  contentEditable
                  ref={visualEditorRef}
                  role="textbox"
                  aria-label="Visual editor"
                  aria-multiline="true"
                  aria-autocomplete="list"
                  aria-controls={slashOpen ? 'texure-slash-menu' : undefined}
                  aria-activedescendant={slashOpen ? 'slash-option-' + slashMenu.index : undefined}
                  onBlur={() => setSlashMenu(null)}
                  onFocus={(e) => {
                    if (e.target === e.currentTarget) document.execCommand('defaultParagraphSeparator', false, 'p');
                  }}
                  onBeforeInput={handleVisualBeforeInput}
                  onInput={(event) => { handleVisualInput(event); updateSlashMenu(event); }}
                  onKeyDown={handleVisualKeyDown}
                  onKeyUp={handleVisualSelectionChange}
                  onMouseUp={handleVisualSelectionChange}
                  onCopy={copyWithControls}
                  onCut={copyWithControls}
                  onPaste={handleVisualPaste}
                  onDragStart={handleVisualDragStart}
                  onDragOver={handleVisualDragOver}
                  onDrop={handleVisualDrop}
                  style={{ outline: 'none', transform: `scale(${visualZoom})`, transformOrigin: 'top center' }}
                />
                {slashOpen && (
                  <div id="texure-slash-menu" role="listbox" aria-label="Insert block"
                    className="fixed z-50 w-40 rounded-md border border-slate-300 bg-white p-1 shadow-lg"
                    style={{ top: slashMenu.top, left: slashMenu.left }}>
                    {slashMenu.options.map((name, index) => (
                      <button key={name} type="button" role="option" id={'slash-option-' + index}
                        aria-selected={index === slashMenu.index} tabIndex={-1}
                        className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-slate-100 aria-selected:bg-blue-100"
                        onMouseDown={event => event.preventDefault()} onClick={() => chooseSlashCommand(name)}>
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* RIGHT: PDF */}
        {ENABLE_PDF_VIEW && (activeTab === 'pdf' || (activeTab === 'both' && splitPreviewMode === 'pdf')) && (
          <div
            className={`flex flex-col bg-white ${activeTab === 'both' ? 'flex-1 min-w-0' : 'w-full'}`}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full ${
                    pdfStatus === 'compiling'
                      ? 'bg-amber-400 animate-pulse'
                      : pdfStatus === 'error'
                        ? 'bg-red-500'
                        : pdfStatus === 'success'
                          ? 'bg-emerald-500'
                          : 'bg-slate-300'
                  }`}
                ></span>
                <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-600 truncate">
                  PDF Preview
                </div>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-700 select-none cursor-pointer">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Auto Compile
                  </span>
                  <span className="relative inline-flex items-center">
                    <input
                      type="checkbox"
                      checked={pdfAutoRefresh}
                      onChange={(e) => setPdfAutoRefresh(e.target.checked)}
                      className="peer sr-only"
                      aria-label="Auto Compile"
                    />
                    <span className="h-5 w-9 rounded-full bg-slate-300 peer-checked:bg-blue-600 transition-colors" />
                    <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm border border-slate-200 transition-transform peer-checked:translate-x-4" />
                  </span>
                </label>
                <button
                  onClick={() => refreshPdfPreview({ force: true })}
                  className="flex items-center gap-2 px-3 py-1.5 bg-white text-slate-700 rounded-md hover:bg-slate-100 transition-colors text-xs font-medium border border-slate-200"
                  title="Refresh PDF preview"
                >
                  <RotateCw size={14} /> Refresh
                </button>
              </div>
            </div>

            {pdfStatus === 'error' && (
              <div className="px-4 py-3 border-b border-slate-200 bg-red-50 text-red-700 text-xs whitespace-pre-wrap break-words">
                {pdfError || 'PDF compilation failed.'}
              </div>
            )}

            {!pdfUrl ? (
              <div className="flex-1 flex items-center justify-center bg-slate-100 text-slate-600 text-sm">
                <div className="max-w-lg text-center px-6">
                  <div className="font-semibold">No PDF rendered yet</div>
                  <div className="mt-1 text-xs text-slate-500">
                    Click Refresh or enable Live to compile your LaTeX into a real PDF preview.
                  </div>
                </div>
              </div>
            ) : (
              <iframe title="PDF Preview" src={pdfUrl} className="flex-1 w-full bg-slate-200" />
            )}
          </div>
        )}
      </div>
    </div>
    {imageOverlayRect && (
      <div
        className="fixed z-40 pointer-events-none"
        style={{
          left: imageOverlayRect.left,
          top: imageOverlayRect.top,
          width: imageOverlayRect.width,
          height: imageOverlayRect.height,
        }}
      >
        <div className="absolute inset-0 rounded border-2 border-blue-500/70" />

        {/* Resize handles */}
        {[
          ['nw', { left: -6, top: -6, cursor: 'nwse-resize' }],
          ['ne', { right: -6, top: -6, cursor: 'nesw-resize' }],
          ['sw', { left: -6, bottom: -6, cursor: 'nesw-resize' }],
          ['se', { right: -6, bottom: -6, cursor: 'nwse-resize' }],
        ].map(([dir, pos]) => (
          <button
            key={dir}
            className="absolute h-3 w-3 rounded-full bg-white border border-blue-500 shadow-sm pointer-events-auto"
            style={pos}
            onPointerDown={(e) => startImageTransform('resize', e, { resizeDir: dir })}
            title="Resize"
          />
        ))}

        {/* Rotate handle */}
        <button
          className="absolute left-1/2 -top-8 -translate-x-1/2 h-7 w-7 rounded-full bg-white border border-blue-500 shadow-sm pointer-events-auto flex items-center justify-center"
          onPointerDown={(e) => startImageTransform('rotate', e)}
          title="Rotate"
        >
          <RotateCw size={14} className="text-slate-700" />
        </button>

        {/* Reset / Close */}
        <div className="absolute -bottom-10 left-1/2 -translate-x-1/2 flex gap-2 pointer-events-auto">
          <button
            className="px-2 py-1 rounded bg-white border border-slate-200 shadow-sm text-[11px] text-slate-700 hover:bg-slate-50"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const img = selectedImageElRef.current;
              if (!img) return;
              img.removeAttribute('data-texure-img-options');
              img.setAttribute('data-texure-img-width', '1');
              img.setAttribute('data-texure-img-angle', '0');
              img.setAttribute('data-texure-img-x', '0');
              img.setAttribute('data-texure-img-y', '0');
              applyImageTransformToDom(img);
              handleVisualInput();
              updateImageOverlay();
            }}
          >
            Reset
          </button>
          <button
            className="px-2 py-1 rounded bg-white border border-slate-200 shadow-sm text-[11px] text-slate-700 hover:bg-slate-50"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => clearImageSelection()}
          >
            Done
          </button>
        </div>
      </div>
    )}
    {imageImportOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
        <div className="w-[92vw] max-w-xl bg-white rounded-lg shadow-xl border border-slate-200 flex flex-col">
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200">
            <div className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <ImagePlus size={16} /> Insert Image
            </div>
            <button
              className="p-1 rounded hover:bg-slate-100"
              onClick={() => { if (!imageImportBusy) setImageImportOpen(false); }}
              title="Close"
            >
              <X size={16} />
            </button>
          </div>

          <div className="p-4 flex flex-col gap-3">
            <button
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-medium text-slate-800"
              disabled={imageImportBusy}
              onClick={async () => {
                setImageImportBusy(true);
                try {
                  restoreEditorSelection();
                  const files = await pickLocalFiles({ accept: 'image/*', multiple: true });
                  await insertTexureImagesFromFiles(files);
                  setImageImportOpen(false);
                } finally {
                  setImageImportBusy(false);
                }
              }}
            >
              <ImageIcon size={16} /> Choose image file(s)
            </button>

            <div className="text-xs text-slate-500 text-center">or</div>

            <div className="flex gap-2">
              <input
                value={imageImportUrl}
                onChange={(e) => setImageImportUrl(e.target.value)}
                placeholder="Paste image URL (https://...)"
                className="flex-1 px-3 py-2 text-sm rounded border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-200"
                disabled={imageImportBusy}
              />
              <button
                className="px-3 py-2 rounded bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={imageImportBusy || !imageImportUrl.trim()}
                onClick={() => {
                  const url = imageImportUrl.trim();
                  if (!url) return;
                  restoreEditorSelection();
                  execCmd('insertImage', url);
                  setImageImportUrl('');
                  setImageImportOpen(false);
                }}
              >
                Insert
              </button>
            </div>

            <div className="text-[11px] text-slate-500">
              Tip: you can also drag & drop images directly onto the page.
            </div>
          </div>
        </div>
      </div>
    )}
    {settingsOpen && (
      <CompilerSettingsDialog
        compilerMode={compilerMode}
        onSelectCompilerMode={selectCompilerMode}
        autosaveEnabled={Boolean(documents.workspace?.enabled)}
        autosaveDisabled={!documents.workspace || documentBusy || Boolean(documents.problem)}
        autosaveProblem={documents.problem}
        onToggleAutosave={() => runDocumentAction(documents.toggle)}
        onShowLogs={showCompileLog}
        onClose={() => setSettingsOpen(false)}
      />
    )}
    {logOpen && (
      <CompilerLogDialog
        loading={logLoading}
        compilerMode={compilerMode}
        compileSummary={compileSummary}
        logText={logText}
        diagnostics={diagnosticItems}
        onJump={(range) => {
          setLogOpen(false);
          setSettingsOpen(false);
          navigateToSource(range);
        }}
        onClose={() => setLogOpen(false)}
      />
    )}
    </React.Fragment>
  );
}

export {
  escapeLatex,
  unescapeLatex,
  latexToHtml,
  htmlToLatex,
  readJSONSafe,
  summarizeLatexLog,
  fetchWithTimeout,
  compileWithWasmLatex,
};
