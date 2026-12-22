const LATEX_ESCAPES = {
  '\\': '\\textbackslash{}',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

// Single pass so the braces of `\textbackslash{}` are not escaped again.
export const escapeLatex = (text) => text.replace(/[\\{}$&#%_^~]/g, (c) => LATEX_ESCAPES[c] || `\\${c}`);
