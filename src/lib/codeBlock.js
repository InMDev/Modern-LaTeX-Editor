export const CODE_ENVIRONMENT_RE = /\\begin\{(verbatim|lstlisting|minted)\}([\s\S]*?)\\end\{\1\}/g;

export const CODE_LANGUAGES = new Map(Object.entries({
  text: 'Plain text', javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python',
  java: 'Java', c: 'C', cpp: 'C++', csharp: 'C#', go: 'Go', rust: 'Rust', bash: 'Bash',
  json: 'JSON', yaml: 'YAML', html: 'HTML', css: 'CSS', latex: 'LaTeX',
}));

const aliases = new Map(Object.entries({
  js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash',
  yml: 'yaml', tex: 'latex', 'c++': 'cpp', 'c#': 'csharp', '[sharp]c': 'csharp',
  plain: 'text', plaintext: 'text',
}));

const driverNames = new Map(Object.entries({ text: '', csharp: '{[Sharp]C}', latex: 'TeX', yaml: 'yaml', bash: 'bash' }));

export function normalizeCodeLanguage(value) {
  const name = value.trim().replace(/^\{([\s\S]*)\}$/, '$1').trim();
  const lower = name.toLowerCase();
  return aliases.get(lower) || (CODE_LANGUAGES.has(lower) ? lower : name || 'text');
}

export function toListingsLanguage(value) {
  const id = normalizeCodeLanguage(value);
  return driverNames.get(id) ?? CODE_LANGUAGES.get(id) ?? '';
}

const languageKey = /^\s*language\s*=\s*([\s\S]+?)\s*$/i;

export function parseListing(body) {
  if (body.startsWith('[')) {
    const options = [];
    let start = 1;
    let braces = 0;
    let brackets = 0;
    for (let i = 1; i < body.length; i++) {
      const char = body[i];
      if (char === '\\') i++;
      else if (char === '{') braces++;
      else if (char === '}') braces--;
      else if (braces === 0) {
        if (char === '[') brackets++;
        else if (char === ']' && brackets > 0) brackets--;
        else if (brackets === 0 && (char === ',' || char === ']')) {
          options.push(body.slice(start, i));
          start = i + 1;
          if (char === ']') {
            const raw = options.findLast((option) => languageKey.test(option))?.match(languageKey)[1];
            return { options, language: normalizeCodeLanguage(raw || ''), code: body.slice(start) };
          }
        }
      }
    }
  }
  return { options: [], language: 'text', code: body };
}

export function listingOptions(value, storedOptions = '') {
  const language = normalizeCodeLanguage(value);
  const previous = parseListing(storedOptions);
  let hasLanguage = false;
  const options = previous.options.map((option) => {
    const match = option.match(languageKey);
    if (!match) return option;
    hasLanguage = true;
    const id = language === previous.language ? normalizeCodeLanguage(match[1]) : language;
    if (!CODE_LANGUAGES.has(id)) return option;
    const name = toListingsLanguage(id);
    if (match[1].toLowerCase() === name.toLowerCase()) return option;
    return name ? `language=${name}` : '';
  });
  const name = toListingsLanguage(language);
  if (!hasLanguage && name) options.push(`language=${name}`);
  const remaining = options.filter(Boolean);
  return remaining.length ? `[${remaining.join(',')}]` : '';
}
