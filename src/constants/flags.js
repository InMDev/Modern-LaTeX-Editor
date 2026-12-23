// Global feature flags for the editor UI
// Toggle these to enable/disable functionality without changing component code.

// Master switch for the visual editor top bar.
// If false, all toolbar buttons are hidden.
export const ENABLE_VISUAL_TOPBAR = true;

// Share links send a document to a sharing service. Off unless the build sets VITE_ENABLE_SHARING=true.
export const ENABLE_SHARING = import.meta.env.VITE_ENABLE_SHARING === 'true';

// The remote compiler sends the whole document to latexonline.cc. Off unless the build sets
// VITE_ENABLE_REMOTE_COMPILER=true. GitHub Pages is static hosting without the /api proxy, so it never has it.
export const ENABLE_REMOTE_COMPILER =
	import.meta.env.VITE_ENABLE_REMOTE_COMPILER === 'true' && import.meta.env.VITE_STATIC_PAGES !== 'true';

// Per-button visibility flags for the visual editor toolbar
export const FEATURE_FLAGS = Object.freeze({
	// History
	showUndo: true,
	showRedo: true,

	// Headings
	showHeading1: true,
	showHeading2: true,
	showHeading3: true,
	showHeading4: true,
	showTitle: true,

	// Text styles
	showBold: true,
	showItalic: true,
	showUnderline: true,

	// Alignment
	showAlignLeft: true,
	showAlignCenter: true,
	showAlignRight: true,
	showAlignJustify: true,

	// Code / Math
	showInlineCode: true,
	showCodeBlock: true,
	showInlineMath: true,
	showDisplayMath: true,

	// Manual spacing
	showNewPage: true,

	// Lists
	showUnorderedList: true,
	showOrderedList: true,

	// Indentation
	showIndent: true,
	showOutdent: true,

	// Links / Media
	showLink: true,
	showImage: true,
});
