import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { createPortal } from 'react-dom';
import {
  Undo,
  Redo,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Indent,
  Outdent,
  Link as LinkIcon,
  Image as ImageIcon,
  Code,
  SquareTerminal,
  FunctionSquare,
  Superscript,
  Sigma,
  ZoomIn,
  ZoomOut,
  Minus,
  Plus,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { MATH_GROUPS } from '../../constants/math';
import { shortcutKeys, usesCommandKey } from '../../lib/visualShortcuts';

function Tooltip({ children }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-1/2 top-full z-50 mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-[11px] text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function IconButton({ icon: Icon, onClick, active, title, shortcut, className = '' }) {
  const keys = shortcutKeys[shortcut];
  const apple = keys && usesCommandKey();
  const alternateRedo = shortcut === 'redo' && !apple;
  const hint = keys ? `${title} (${apple ? 'Cmd' : 'Ctrl'}+${keys}${alternateRedo ? ' or Ctrl+Y' : ''})` : title;
  const shortcuts = keys ? `${apple ? 'Meta' : 'Control'}+${keys}${alternateRedo ? ' Control+Y' : ''}` : undefined;
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onClick?.(e)}
      title={hint}
      aria-label={title}
      aria-pressed={active}
      aria-keyshortcuts={shortcuts}
      className={`relative group rounded p-1.5 text-slate-700 hover:bg-slate-100 transition-colors ${
        active ? 'bg-slate-200 text-blue-800' : ''
      } ${className}`}
    >
      <Icon size={16} />
      <span className="sr-only">{title}</span>
      <Tooltip>{hint}</Tooltip>
    </button>
  );
}

function LabeledButton({ icon: Icon, label, onClick, title, className = '' }) {
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onClick?.(e)}
      title={title || label}
      aria-label={title || label}
      className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors ${className}`}
    >
      {Icon && <Icon size={14} className="text-slate-600" />}
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function Group({ title, children }) {
  return (
    <div
      className="flex flex-shrink-0 items-center rounded-md border border-slate-200 bg-white px-1.5 py-1"
      title={title}
      aria-label={title}
    >
      <div className="flex flex-nowrap items-center gap-1">{children}</div>
    </div>
  );
}

function Menu({ label, items, onChoose, ariaLabel }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const buttonRef = useRef(null);
  const [menuPos, setMenuPos] = useState(null);

  useEffect(() => {
    const onPointerDown = (e) => {
      const rootEl = rootRef.current;
      const menuEl = menuRef.current;
      if (rootEl && rootEl.contains(e.target)) return;
      if (menuEl && menuEl.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;

    const update = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const minW = 176;
      const viewportW = window.innerWidth || 0;
      const left = Math.max(8, Math.min(rect.left, Math.max(8, viewportW - minW - 8)));
      const top = rect.bottom + 6;
      setMenuPos({ left, top, minWidth: Math.max(minW, Math.round(rect.width)) });
    };

    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel || label}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
      >
        {label} <ChevronDown size={14} />
      </button>
      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: 'fixed', left: menuPos.left, top: menuPos.top, minWidth: menuPos.minWidth }}
            className="z-[100] overflow-hidden rounded-md border border-slate-200 bg-white shadow-lg"
          >
            {items.map((it) => (
              <button
                key={it.key}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChoose?.(it);
                  setOpen(false);
                }}
                role="menuitem"
                className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
              >
                <div className="font-medium">{it.label}</div>
                {it.hint && <div className="text-[11px] text-slate-500">{it.hint}</div>}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}

function MathPalette({ katexLoaded, activeGroup, onActiveGroupChange, onInsert }) {
  const groupKeys = useMemo(() => Object.keys(MATH_GROUPS), []);
  const group = MATH_GROUPS[activeGroup] || MATH_GROUPS.structures;

  return (
    <div className="w-full" data-texure-math-palette>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 px-2 py-1 text-xs font-bold text-blue-800 uppercase tracking-wider select-none">
            <Sigma size={14} /> Equation Tools
          </div>
          <div className="h-4 w-px bg-slate-200" />
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <span className="text-[11px] uppercase tracking-wider text-slate-500">Group</span>
            <select
              value={activeGroup}
              onChange={(e) => onActiveGroupChange?.(e.target.value)}
              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              {groupKeys.map((key) => (
                <option key={key} value={key}>
                  {MATH_GROUPS[key].label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="mt-2 max-h-[140px] overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-2">
        <div className={`flex flex-wrap ${activeGroup === 'multidim' ? 'gap-2' : 'gap-1'} items-center`}>
          {group.symbols.map((sym, idx) => {
            const isStructure = activeGroup === 'structures' || activeGroup === 'multidim';
            const isMatrix = activeGroup === 'multidim';
            const title = sym.desc || sym.cmd || sym.label || sym.char || 'Insert';
            return (
              <button
                key={idx}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onInsert?.(sym.cmd)}
                className={`${
                  isMatrix ? 'px-3' : isStructure ? 'w-10 px-2' : 'w-8'
                } relative group h-8 flex items-center justify-center rounded hover:bg-white hover:shadow-sm hover:border hover:border-slate-200 text-slate-700 text-sm transition-all`}
                title={title}
                aria-label={title}
              >
                {sym.preview && katexLoaded ? (
                  <span
                    className="leading-none"
                    dangerouslySetInnerHTML={{
                      __html: katex.renderToString(sym.preview, { displayMode: false, throwOnError: false, trust: false }),
                    }}
                  />
                ) : sym.char ? (
                  sym.char
                ) : (
                  <span className="font-sans text-xs">{sym.label}</span>
                )}
                <span className="sr-only">{title}</span>
                <Tooltip>{title}</Tooltip>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function RibbonToolbar({
  ff = {},
  enableVisualTopbar,
  isMathActive,
  isInlineCodeActive = false,
  selectionMarks = {},
  selectionFont,
  katexLoaded,
  zoom,
  onZoomChange,
  actions,
  onInsertMathSymbol,
  onFocusMathInput,
}) {
  const TAB_KEY = 'texure.ribbon.activeTab';
  const COLLAPSE_KEY = 'texure.ribbon.collapsed';
  const FONT_SIZE_KEY = 'texure.ribbon.fontSizePx';
  const FONT_FAMILY_KEY = 'texure.ribbon.fontFamily';

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY);
      return ['home', 'insert', 'view'].includes(saved) ? saved : 'home';
    } catch {
      return 'home';
    }
  });
  const [fontSizeInput, setFontSizeInput] = useState(() => {
    try {
      const raw = localStorage.getItem(FONT_SIZE_KEY);
      const n = raw != null ? Number(raw) : NaN;
      if (Number.isFinite(n)) return String(Math.max(6, Math.min(96, Math.round(n))));
    } catch {
      /* ignore */
    }
    return '14';
  });
  const [fontFamilyChoice, setFontFamilyChoice] = useState(() => {
    try {
      const v = localStorage.getItem(FONT_FAMILY_KEY);
      if (v === 'sans' || v === 'mono' || v === 'serif') return v;
    } catch {
      /* ignore */
    }
    return 'serif';
  });
  const fontSizeEdited = useRef(false);
  useLayoutEffect(() => {
    if (selectionFont && !fontSizeEdited.current) setFontSizeInput(String(selectionFont.size));
  }, [selectionFont]);
  const lastNonContextTabRef = useRef(activeTab === 'equation' ? 'home' : activeTab);
  const [mathGroup, setMathGroup] = useState('structures');

  useEffect(() => {
    if (activeTab === 'equation') return;
    try {
      localStorage.setItem(TAB_KEY, activeTab);
    } catch {
      /* ignore */
    }
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, String(collapsed));
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      const n = Number(fontSizeInput);
      if (Number.isFinite(n)) localStorage.setItem(FONT_SIZE_KEY, String(n));
    } catch {
      /* ignore */
    }
  }, [fontSizeInput]);

  useEffect(() => {
    try {
      localStorage.setItem(FONT_FAMILY_KEY, fontFamilyChoice);
    } catch {
      /* ignore */
    }
  }, [fontFamilyChoice]);

  useEffect(() => {
    if (activeTab !== 'equation') lastNonContextTabRef.current = activeTab;
  }, [activeTab]);

  useLayoutEffect(() => {
    if (isMathActive) {
      setCollapsed(false);
      setActiveTab('equation');
      return;
    }
    if (activeTab === 'equation') setActiveTab(lastNonContextTabRef.current || 'home');
  }, [isMathActive]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enableVisualTopbar) return null;

  // Equation mode can close before the effect restores the previous tab. Keep
  // its panel visible during that transition instead of rendering an empty bar.
  const shownTab = !isMathActive && activeTab === 'equation' ? lastNonContextTabRef.current || 'home' : activeTab;
  const canZoom = typeof zoom === 'number' && typeof onZoomChange === 'function';
  const hasParagraphAlign = ff.showAlignLeft || ff.showAlignCenter || ff.showAlignRight || ff.showAlignJustify;
  const hasLists = ff.showUnorderedList || ff.showOrderedList;
  const hasIndent = ff.showIndent || ff.showOutdent;
  const hasTextStyles = ff.showBold || ff.showItalic || ff.showUnderline || ff.showInlineCode;
  const hasHeadings = ff.showTitle || ff.showHeading1 || ff.showHeading2 || ff.showHeading3 || ff.showHeading4;
  const hasInsertEquations = ff.showInlineMath || ff.showDisplayMath;
  const hasInsertCode = ff.showInlineCode || ff.showCodeBlock;
  const hasInsertLayout = ff.showHSpace || ff.showVSpace || ff.showNewPage;
  const hasMedia = ff.showLink || ff.showImage;
  const tabs = [
    { key: 'home', label: 'Home' },
    { key: 'insert', label: 'Insert' },
    { key: 'view', label: 'View' },
    ...(isMathActive ? [{ key: 'equation', label: 'Equation' }] : []),
  ];

  const headingItems = [
    { key: 'p', label: 'Normal', hint: 'Paragraph' },
    ...(ff.showTitle ? [{ key: 'title', label: 'Title', hint: 'Heading 1' }] : []),
    ...(ff.showHeading1 ? [{ key: 'h1', label: 'Heading 1', hint: 'H1' }] : []),
    ...(ff.showHeading2 ? [{ key: 'h2', label: 'Heading 2', hint: 'H2' }] : []),
    ...(ff.showHeading3 ? [{ key: 'h3', label: 'Heading 3', hint: 'H3' }] : []),
    ...(ff.showHeading4 ? [{ key: 'h4', label: 'Heading 4', hint: 'H4' }] : []),
  ];

  const clampFontSizePx = (n) => {
    const num = Math.round(Number(n));
    if (!Number.isFinite(num)) return null;
    return Math.max(6, Math.min(96, num));
  };

  const applyFontSize = (n) => {
    const px = clampFontSizePx(n);
    if (px == null) {
      setFontSizeInput((prev) => String(clampFontSizePx(prev) ?? 14));
      return;
    }
    setFontSizeInput(String(px));
    actions?.applyFontSizePx?.(px);
  };

  const applyFontFamily = (choice) => {
    const c = choice === 'sans' || choice === 'mono' ? choice : 'serif';
    setFontFamilyChoice(c);
    if (c === 'sans') actions?.applyFontFamily?.('sans-serif');
    else if (c === 'mono') actions?.applyFontFamily?.('monospace');
    else actions?.applyFontFamily?.('serif');
  };

  return (
    <div className="w-full border-b border-slate-200 bg-slate-50">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-2 py-1.5">
        <div className="flex items-center gap-1">
          {ff.showUndo && <IconButton icon={Undo} onClick={() => actions.execCmd('undo')} title="Undo" shortcut="undo" />}
          {ff.showRedo && <IconButton icon={Redo} onClick={() => actions.execCmd('redo')} title="Redo" shortcut="redo" />}
        </div>

        <div role="tablist" aria-label="Ribbon Tabs" className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
          {tabs.map((t) => {
            const selected = shownTab === t.key;
            const isContext = t.key === 'equation';
            const tabId = `texure-ribbon-tab-${t.key}`;
            const panelId = `texure-ribbon-panel-${t.key}`;
            return (
              <button
                key={t.key}
                role="tab"
                id={tabId}
                aria-selected={selected}
                aria-controls={panelId}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setActiveTab(t.key);
                  if (collapsed) setCollapsed(false);
                }}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selected
                    ? isContext
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-white text-slate-900 shadow-sm border border-slate-200'
                    : isContext
                      ? 'text-blue-700 hover:bg-blue-50'
                      : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto">
          {canZoom && (
            <>
              <IconButton
                icon={ZoomOut}
                onClick={() => onZoomChange(Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10))}
                title="Zoom Out"
              />
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onZoomChange(1)}
                title="Reset Zoom"
                aria-label="Reset Zoom"
                className="relative group rounded px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors tabular-nums"
              >
                {Math.round(zoom * 100)}%
                <span className="sr-only">Reset Zoom</span>
                <Tooltip>Reset Zoom</Tooltip>
              </button>
              <IconButton
                icon={ZoomIn}
                onClick={() => onZoomChange(Math.min(2, Math.round((zoom + 0.1) * 10) / 10))}
                title="Zoom In"
              />
            </>
          )}
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setCollapsed((v) => !v)}
            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 transition-colors"
            title={collapsed ? 'Expand Ribbon' : 'Collapse Ribbon'}
            aria-label={collapsed ? 'Expand Ribbon' : 'Collapse Ribbon'}
          >
            {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
        </div>
      </div>

	      {!collapsed && (
	        <div className="px-2 py-1">
	          {shownTab === 'home' && (
	            <div
	              role="tabpanel"
              id="texure-ribbon-panel-home"
              aria-labelledby="texure-ribbon-tab-home"
	              className="flex flex-nowrap items-center gap-1 overflow-x-auto"
	            >
	              <Group title="Font">
	                <label className="flex items-center gap-1 text-xs text-slate-700">
	                  <span className="sr-only">Family</span>
	                  <select
	                    value={selectionFont?.family ?? fontFamilyChoice}
	                    onChange={(e) => applyFontFamily(e.target.value)}
	                    className="w-[92px] rounded border border-slate-200 bg-white px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
	                  >
	                    <option value="serif">Serif</option>
	                    <option value="sans">Sans</option>
	                    <option value="mono">Monospace</option>
	                  </select>
	                </label>

	                <div className="flex items-center gap-0.5">
	                  <button
	                    onMouseDown={(e) => e.preventDefault()}
	                    onClick={() => applyFontSize((clampFontSizePx(fontSizeInput) ?? 14) - 1)}
	                    title="Decrease font size (1px)"
	                    aria-label="Decrease font size (1px)"
	                    className="rounded p-1 text-slate-700 hover:bg-slate-100 transition-colors"
	                  >
	                    <Minus size={16} />
	                  </button>
	                  <input
	                    type="number"
	                    inputMode="numeric"
	                    min={6}
	                    max={96}
	                    step={1}
	                    value={fontSizeInput}
	                    onChange={(e) => { fontSizeEdited.current = true; setFontSizeInput(e.target.value); }}
	                    onKeyDown={(e) => {
	                      if (e.key !== 'Enter') return;
	                      e.preventDefault();
	                      fontSizeEdited.current = false;
	                      applyFontSize(fontSizeInput);
	                    }}
	                    onBlur={() => {
	                      if (!fontSizeEdited.current) return;
	                      fontSizeEdited.current = false;
	                      applyFontSize(fontSizeInput);
	                    }}
	                    className="w-[52px] rounded border border-slate-200 bg-white px-1.5 py-1 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-200"
	                    aria-label="Font size in pixels"
	                  />
	                  <button
	                    onMouseDown={(e) => e.preventDefault()}
	                    onClick={() => applyFontSize((clampFontSizePx(fontSizeInput) ?? 14) + 1)}
	                    title="Increase font size (1px)"
	                    aria-label="Increase font size (1px)"
	                    className="rounded p-1 text-slate-700 hover:bg-slate-100 transition-colors"
	                  >
	                    <Plus size={16} />
	                  </button>
	                </div>
	              </Group>

	              {hasTextStyles && (
	                <Group title="Styles">
	                  {ff.showBold && <IconButton icon={Bold} onClick={() => actions.execCmd('bold')} title="Bold" shortcut="bold" active={Boolean(selectionMarks.bold)} />}
	                  {ff.showItalic && <IconButton icon={Italic} onClick={() => actions.execCmd('italic')} title="Italic" shortcut="italic" active={Boolean(selectionMarks.italic)} />}
                  {ff.showUnderline && <IconButton icon={Underline} onClick={() => actions.execCmd('underline')} title="Underline" shortcut="underline" active={Boolean(selectionMarks.underline)} />}
                  {ff.showInlineCode && (
                    <IconButton icon={Code} onClick={() => actions.insertInlineCode?.()} active={isInlineCodeActive} title="Inline Code" shortcut="inlineCode" />
                  )}
                </Group>
              )}

              {hasHeadings && (
                <Group title="Headings">
                  <Menu
                    label="Styles"
                    ariaLabel="Heading Styles"
                    items={headingItems}
                    onChoose={(it) => {
                      if (it.key === 'p') actions.execCmd('formatBlock', 'P');
                      else if (it.key === 'title') actions.execCmd('formatBlock', 'H1');
                      else actions.execCmd('formatBlock', it.key.toUpperCase());
                    }}
                  />
                </Group>
              )}

              {(hasParagraphAlign || hasLists || hasIndent) && (
                <Group title="Paragraph">
                  {ff.showAlignLeft && <IconButton icon={AlignLeft} onClick={() => actions.execCmd('justifyLeft')} title="Align Left" />}
                  {ff.showAlignCenter && <IconButton icon={AlignCenter} onClick={() => actions.execCmd('justifyCenter')} title="Align Center" />}
                  {ff.showAlignRight && <IconButton icon={AlignRight} onClick={() => actions.execCmd('justifyRight')} title="Align Right" />}
                  {ff.showAlignJustify && <IconButton icon={AlignJustify} onClick={() => actions.execCmd('justifyFull')} title="Justify" />}
                  {hasParagraphAlign && hasLists && <div className="h-5 w-px bg-slate-200 mx-1" />}
                  {ff.showUnorderedList && <IconButton icon={List} onClick={() => actions.execCmd('insertUnorderedList')} title="Bullet List" />}
                  {ff.showOrderedList && <IconButton icon={ListOrdered} onClick={() => actions.execCmd('insertOrderedList')} title="Numbered List" />}
                  {(hasIndent && (hasParagraphAlign || hasLists)) && <div className="h-5 w-px bg-slate-200 mx-1" />}
                  {ff.showIndent && <IconButton icon={Indent} onClick={() => actions.execCmd('indent')} title="Increase Indent" />}
                  {ff.showOutdent && <IconButton icon={Outdent} onClick={() => actions.execCmd('outdent')} title="Decrease Indent" />}
                </Group>
              )}
            </div>
          )}

          {shownTab === 'insert' && (
            <div
              role="tabpanel"
              id="texure-ribbon-panel-insert"
              aria-labelledby="texure-ribbon-tab-insert"
              className="flex flex-nowrap items-center gap-1 overflow-x-auto"
            >
              {hasInsertEquations && (
                <Group title="Equations">
                  {ff.showInlineMath && (
                    <LabeledButton
                      icon={Sigma}
                      label="Inline"
                      onClick={() => actions.insertMathElement?.(false)}
                      title="Inline Equation ($...$)"
                    />
                  )}
                  {ff.showDisplayMath && (
                    <LabeledButton
                      icon={FunctionSquare}
                      label="Block"
                      onClick={() => actions.insertMathElement?.(true)}
                      title="Display Equation (\\[...\\])"
                    />
                  )}
                </Group>
              )}

              <Group title="References">
                <LabeledButton icon={Superscript} label="Footnote" title="Insert footnote" onClick={actions.insertFootnote} />
              </Group>
              {hasInsertCode && (
                <Group title="Code">
                  {ff.showInlineCode && (
                    <LabeledButton
                      icon={Code}
                      label="Inline"
                      onClick={() => actions.insertInlineCode?.()}
                      title="Inline Code"
                    />
                  )}
                  {ff.showCodeBlock && (
                    <LabeledButton
                      icon={SquareTerminal}
                      label="Block"
                      onClick={() => actions.insertCodeBlock?.()}
                      title="Code Block"
                    />
                  )}
                </Group>
              )}

              {hasInsertLayout && (
                <Group title="Layout">
                  {ff.showHSpace && (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => actions.insertHSpace?.()}
                      className="rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                      title="Horizontal Space (\\hspace{...})"
                      aria-label="Horizontal Space (\\hspace{...})"
                    >
                      Horizontal Space
                    </button>
                  )}
                  {ff.showVSpace && (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => actions.insertVSpace?.()}
                      className="rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                      title="Vertical Space (\\vspace{...})"
                      aria-label="Vertical Space (\\vspace{...})"
                    >
                      Vertical Space
                    </button>
                  )}
                  {ff.showNewPage && (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => actions.insertNewPage?.()}
                      className="rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                      title="Page Break (\\newpage)"
                      aria-label="Page Break (\\newpage)"
                    >
                      Page Break
                    </button>
                  )}
                </Group>
              )}

              {hasMedia && (
                <Group title="Media">
                  {ff.showLink && <IconButton icon={LinkIcon} onClick={actions.insertLink} title="Link" />}
                  {ff.showImage && <IconButton icon={ImageIcon} onClick={actions.insertImage} title="Image" />}
                </Group>
              )}
            </div>
          )}

	          {shownTab === 'view' && (
	            <div
	              role="tabpanel"
	              id="texure-ribbon-panel-view"
	              aria-labelledby="texure-ribbon-tab-view"
	              className="flex flex-nowrap items-center gap-1 overflow-x-auto"
	            >
              <Group title="Zoom">
                {canZoom ? (
                  <>
                    <IconButton
                      icon={ZoomOut}
                      onClick={() => onZoomChange(Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10))}
                      title="Zoom Out"
                    />
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onZoomChange(1)}
                      title="Reset Zoom"
                      aria-label="Reset Zoom"
                      className="relative group rounded px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors tabular-nums"
                    >
                      {Math.round(zoom * 100)}%
                      <span className="sr-only">Reset Zoom</span>
                      <Tooltip>Reset Zoom</Tooltip>
                    </button>
                    <IconButton
                      icon={ZoomIn}
                      onClick={() => onZoomChange(Math.min(2, Math.round((zoom + 0.1) * 10) / 10))}
                      title="Zoom In"
                    />
                  </>
                ) : (
                  <div className="text-xs text-slate-500">Zoom unavailable</div>
                )}
              </Group>
            </div>
          )}

          {shownTab === 'equation' && isMathActive && (
            <div
              role="tabpanel"
              id="texure-ribbon-panel-equation"
              aria-labelledby="texure-ribbon-tab-equation"
              className="flex flex-wrap items-stretch gap-2"
            >
              <div className="w-full rounded-md border border-blue-200 bg-white px-2 py-2">
                <MathPalette
                  katexLoaded={katexLoaded}
                  activeGroup={mathGroup}
                  onActiveGroupChange={(group) => { setMathGroup(group); onFocusMathInput?.(); }}
                  onInsert={onInsertMathSymbol}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
