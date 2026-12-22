import { findSourceMatches, sourceReplacement } from './sourceSearch';

self.onmessage = ({ data: { source, query, regex, replacement, match } }) => {
  try {
    if (replacement === undefined) self.postMessage({ matches: findSourceMatches(source, query, regex) });
    else self.postMessage({ updated: sourceReplacement(source, query, regex, replacement, match), match });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
