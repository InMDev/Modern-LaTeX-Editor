const related = { label: 'reference', reference: 'label', citation: 'bibliography', bibliography: 'citation' };

export function relatedLinks(links, offset) {
  const underCaret = links.filter(link => link.start <= offset && offset < link.end);
  const key = underCaret.find(link => link.keyStart <= offset && offset <= link.keyEnd);
  const origins = key ? [key] : underCaret;
  return links.filter(target => origins.some(origin => origin.name === target.name && related[origin.kind] === target.kind));
}

export function currentHeading(headings, offset) {
  return headings.findLast(heading => heading.start <= offset);
}

export function visibleHeadings(headings, collapsed) {
  let hiddenBelow = Infinity;
  return headings.flatMap((heading, index) => {
    if (heading.level > hiddenBelow) return [];
    const hasChildren = headings[index + 1]?.level > heading.level;
    hiddenBelow = collapsed.has(heading.start) ? heading.level : Infinity;
    return [{ ...heading, hasChildren }];
  });
}
