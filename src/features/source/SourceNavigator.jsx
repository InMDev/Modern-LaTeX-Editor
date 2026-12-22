import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { currentHeading, visibleHeadings } from './outlineNavigation';

export function linkText(link) {
  return '\\' + link.command + '{' + link.name + '}';
}

export default function SourceNavigator({ outline, position, navigate, search, onClose }) {
  const [collapsed, setCollapsed] = useState(new Set());
  const [replacement, setReplacement] = useState('');
  const { query, setQuery, regex, setRegex, matches, active, error, pending, move, replace } = search;
  const current = currentHeading(outline.headings, position);
  const field = 'w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-sm';
  const action = 'rounded border border-slate-300 px-2 py-1 hover:bg-slate-100 disabled:opacity-50';
  return (
    <aside aria-label="Find and outline" className="source-navigator overflow-auto border-slate-200 bg-white p-3 text-xs text-slate-800"
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <form onSubmit={event => { event.preventDefault(); move(1); }} className="space-y-2">
        <label className="block font-medium">Find
          <input id="source-find-query" autoFocus className={field} value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={regex} onChange={event => setRegex(event.target.checked)} /> Regular expression
        </label>
        <p role="status" aria-live="polite" aria-atomic="true" className={error ? 'text-red-700' : 'text-slate-600'}>
          {error || (pending ? 'Searching…' : query && (active >= 0 && matches[active] ? 'Match ' + (active + 1) + ' of ' + matches.length :
            matches.length + (matches.length === 1 ? ' match' : ' matches')))}
        </p>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={action} aria-label="Previous match" disabled={!matches.length} onClick={() => move(-1)}>Previous</button>
          <button className={action} aria-label="Next match" disabled={!matches.length}>Next</button>
        </div>
        <label className="block font-medium">Replace with
          <input className={field} value={replacement} onChange={event => setReplacement(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={action} disabled={!matches.length} onClick={() => replace(replacement, matches[active] || matches[0])}>Replace</button>
          <button type="button" className={action} disabled={!matches.length} onClick={() => replace(replacement)}>Replace all</button>
        </div>
      </form>
      <h2 className="mb-1 mt-4 border-t pt-3 text-sm font-semibold">Document outline</h2>
      {!outline.headings.length && <p className="text-slate-600">No headings</p>}
      <ul>
        {visibleHeadings(outline.headings, collapsed).map(heading => {
          const expanded = !collapsed.has(heading.start);
          return <li key={heading.start} style={{ paddingLeft: Math.max(0, heading.level - 2) * 8 }} className="flex items-center">
            {heading.hasChildren && <button type="button" aria-label={(expanded ? 'Collapse ' : 'Expand ') + heading.name}
              aria-expanded={expanded} className="shrink-0 p-1" onClick={() => {
                const next = new Set(collapsed);
                if (expanded) next.add(heading.start);
                else next.delete(heading.start);
                setCollapsed(next);
              }}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}
            <button type="button" className="min-w-0 break-words rounded px-1 py-1 text-left hover:bg-slate-100 aria-[current=location]:bg-blue-100"
              aria-current={current?.start === heading.start ? 'location' : undefined} onClick={() => navigate(heading)}>{heading.name}</button>
          </li>;
        })}
      </ul>
      <details open className="mt-3">
        <summary className="cursor-pointer font-semibold">Labels and references</summary>
        {!outline.links.length && <p className="mt-1 text-slate-600">No labels or references</p>}
        <ul>{outline.links.map(link =>
          <li key={link.keyStart}>
            <button type="button" className="max-w-full break-all rounded px-1 py-1 text-left font-mono hover:bg-slate-100"
              onClick={() => navigate({ start: link.keyStart, end: link.keyEnd })}>{linkText(link)}</button>
          </li>
        )}</ul>
      </details>
    </aside>
  );
}
