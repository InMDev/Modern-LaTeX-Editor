function countBefore(list, boundary) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (list[middle] < boundary) low = middle + 1;
    else high = middle;
  }
  return low;
}

// A native textarea treats CRLF as one UTF-16 position. Stored documents retain their line endings.
export function sourceOffsets(source) {
  const lineFeeds = [];
  const displayEnds = [];
  for (const pair of source.matchAll(/\r\n/g)) {
    displayEnds.push(pair.index + 1 - lineFeeds.length);
    lineFeeds.push(pair.index + 1);
  }
  return {
    toDisplay: raw => raw - countBefore(lineFeeds, raw),
    toSource: display => display + countBefore(displayEnds, display + 1),
  };
}
