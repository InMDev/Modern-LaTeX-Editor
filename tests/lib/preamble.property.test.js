// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ensureUsePackagesInPreamble, inferRequiredPackages } from '../../src/lib/preamble';

const packages = fc.constantFrom('graphicx', 'hyperref', 'listings', 'ragged2e', 'amsmath', 'xcolor', 'geometry');
const uniquePackages = fc.uniqueArray(packages, { maxLength: 7 });
const run = (property) => fc.assert(property, { numRuns: 200, seed: 20261221 });
const begin = '\\begin{document}';

// Only complete declarations and unique requested names are generated. The
// implementation does not deduplicate repeated names within one request.
const scenarios = uniquePackages.chain((names) =>
  fc.record({
    existing: fc.subarray(names),
    wanted: fc.shuffledSubarray(names),
    options: fc.boolean(),
    withBegin: fc.boolean(),
  }),
);

function declarations(text) {
  return [...text.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/g)]
    .flatMap((match) => match[1].split(',').map((name) => name.trim()));
}

describe('preamble properties', () => {
  it('adds each requested package once and is idempotent', () => {
    run(fc.property(scenarios, ({ existing, wanted, options, withBegin }) => {
      const line = existing.length
        ? `\\usepackage${options ? '[demo]' : ''}{ ${existing.join(', ')} }\n`
        : '';
      const original = `\\documentclass{article}\n${line}${withBegin ? `${begin}\nBody` : ''}`;
      const actual = ensureUsePackagesInPreamble(original, wanted);
      const declared = declarations(actual);

      expect(new Set(declared)).toEqual(new Set([...existing, ...wanted]));
      expect(declared).toHaveLength(new Set(declared).size);
      expect(ensureUsePackagesInPreamble(actual, wanted)).toBe(actual);
      if (withBegin) {
        expect(actual.endsWith(`${begin}\nBody`)).toBe(true);
        const beforeBegin = actual.slice(0, actual.indexOf(begin));
        expect(beforeBegin).toContain('\\documentclass{article}');
        expect(declarations(beforeBegin)).toEqual(declared);
      }
    }));
  });

  it('keeps the original preamble when all requested packages already exist', () => {
    run(fc.property(uniquePackages, (existing) => {
      const original = `\\documentclass{article}\n\\usepackage[demo]{ ${existing.join(', ')} }\n${begin}`;
      expect(ensureUsePackagesInPreamble(original, existing)).toBe(original);
    }));
  });

  it('infers each package once from the supported commands', () => {
    const triggers = [
      { source: '\\includegraphics{image.png}', package: 'graphicx' },
      { source: '\\begin{justify}', package: 'ragged2e' },
      { source: '\\href{https://example.com}{link}', package: 'hyperref' },
      { source: '\\begin{lstlisting}', package: 'listings' },
    ];
    run(fc.property(fc.array(fc.constantFrom(...triggers), { maxLength: 12 }), (commands) => {
      const result = inferRequiredPackages(commands.map((command) => command.source).join('\n'));
      expect(new Set(result)).toEqual(new Set(commands.map((command) => command.package)));
      expect(result).toHaveLength(new Set(result).size);
    }));
  });
});
