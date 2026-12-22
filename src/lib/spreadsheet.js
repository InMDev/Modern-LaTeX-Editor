import { escapeLatex } from './latexText';

// Clipboard cells are displayed and compiled as literal text, including leading formula characters.
const isRectangle = (rows) => rows.length > 0 && rows[0].length > 0 &&
  rows.every(row => row.length === rows[0].length);

function tsvRows(plain) {
  if (!plain?.includes('\t')) return null;
  const text = plain.replace(/\r\n?/g, '\n');
  const field = /"((?:[^"]|"")*)"|([^\t\n]*)/y;
  const rows = [[]];
  let offset = 0;
  while (offset <= text.length) {
    field.lastIndex = offset;
    const match = field.exec(text);
    const separator = text[field.lastIndex];
    if (separator && separator !== '\t' && separator !== '\n') return null;
    rows.at(-1).push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (!separator || (separator === '\n' && field.lastIndex + 1 === text.length)) break;
    if (separator === '\n') rows.push([]);
    offset = field.lastIndex + 1;
  }
  return isRectangle(rows) && rows[0].length > 1 ? rows : null;
}

export function spreadsheetRows(plain, html) {
  if (!html) return tsvRows(plain);
  if (!/<table[\s>]/i.test(html)) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const tables = template.content.querySelectorAll('table');
  if (tables.length !== 1) return null;
  const [table] = tables;
  table.remove();
  for (const node of template.content.querySelectorAll('style,script,xml')) node.remove();
  if (template.content.textContent.trim()) return null;
  if (Array.from(table.querySelectorAll('td,th')).some(cell => cell.rowSpan !== 1 || cell.colSpan !== 1)) return null;
  // Excel and Sheets also supply TSV. It preserves displayed breaks inside cells even when the HTML uses layout wrappers.
  const plainRows = tsvRows(plain);
  if (plainRows && plainRows.length === table.rows.length &&
      Array.from(table.rows).every((row, index) => row.cells.length === plainRows[index].length)) return plainRows;
  for (const node of table.querySelectorAll('style,script')) node.remove();
  for (const br of table.querySelectorAll('br')) br.replaceWith('\n');
  const rows = Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent));
  return isRectangle(rows) && (rows.length > 1 || rows[0].length > 1) ? rows : null;
}

export function spreadsheetHtml(rows) {
  const table = document.createElement('table');
  table.className = 'texure-table';
  table.setAttribute('contenteditable', 'false');
  table.setAttribute('aria-label', 'Spreadsheet table');
  const tbody = table.createTBody();
  rows.forEach((values, r) => {
    const row = tbody.insertRow();
    values.forEach((value, c) => {
      const field = document.createElement('textarea');
      field.rows = value.split('\n').length;
      field.setAttribute('aria-label', `Row ${r + 1}, column ${c + 1}`);
      // HTML consumes a newline immediately following a textarea start tag.
      field.defaultValue = value.startsWith('\n') ? '\n' + value : value;
      row.insertCell().append(field);
    });
  });
  return table.outerHTML;
}

const special = {
  '\\textbackslash{}': '\\', '\\textasciicircum{}': '^', '\\textasciitilde{}': '~',
  '\\textless{}': '<', '\\textgreater{}': '>', '\\textbar{}': '|', '\\hspace*{2em}': '\t',
};
const extra = { '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}', '\t': '\\hspace*{2em}' };
const encodeCell = (value) => {
  const lines = value.split('\n').map(line => escapeLatex(line).replace(/[<>|\t]/g, char => extra[char]));
  return lines.length > 1 ? `{\\shortstack[l]{${lines.map(line => `{${line}}`).join('\\\\')}}}` : `{${lines[0]}}`;
};

export function spreadsheetLatex(rows) {
  const body = rows.map(row => row.map(encodeCell).join(' & ') + ' \\\\');
  return [`\\begin{tabular}{${'l'.repeat(rows[0].length)}}`, ...body, '\\end{tabular}'].join('\n');
}

// Read only the literal-cell grammar we emit. Handwritten LaTeX may use arbitrary commands.
export function parseSpreadsheet(columns, body) {
  const rows = [];
  for (const line of body.split('\n')) {
    if (!line.endsWith(' \\\\')) return null;
    const cells = line.slice(0, -3).split(' & ');
    if (cells.length !== columns.length) return null;
    const row = [];
    for (const cell of cells) {
      let contents = cell.slice(1, -1);
      if (contents.startsWith('\\shortstack[l]{{') && contents.endsWith('}}')) {
        contents = contents.slice('\\shortstack[l]{{'.length, -2).split('}\\\\{').join('\n');
      }
      const value = contents.replace(/\\(?:text(?:backslash|asciicircum|asciitilde|less|greater|bar)\{\}|hspace\*\{2em\}|[{}$&#%_])/g,
        token => special[token] ?? token.slice(1));
      if (encodeCell(value) !== cell) return null;
      row.push(value);
    }
    rows.push(row);
  }
  return rows;
}
