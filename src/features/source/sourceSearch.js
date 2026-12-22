export function findSourceMatches(source, query, regex) {
  if (!query) return [];
  const matches = [];
  if (regex) {
    for (const match of source.matchAll(new RegExp(query, 'gmu'))) {
      matches.push({ start: match.index, end: match.index + match[0].length });
    }
  } else {
    let start = source.indexOf(query);
    while (start >= 0) {
      const end = start + query.length;
      matches.push({ start, end });
      start = source.indexOf(query, end);
    }
  }
  return matches;
}

// A sticky match preserves lookbehind, anchors and JavaScript capture substitutions for Replace.
export function sourceReplacement(source, query, regex, replacement, match) {
  if (!query) return source;
  if (!match) return regex ? source.replace(new RegExp(query, 'gmu'), replacement) : source.replaceAll(query, () => replacement);
  if (!regex) return source.slice(0, match.start) + replacement + source.slice(match.end);
  const expression = new RegExp(query, 'ymu');
  expression.lastIndex = match.start;
  return source.replace(expression, replacement);
}
