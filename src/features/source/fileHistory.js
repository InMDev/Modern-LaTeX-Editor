// The undo history of one file, shared by its source and visual panes. It outlives the editor, so a file that is opened
// again can still be undone. Undo takes back what was done in this file and keeps what other files or tools changed.
//
// A state is { source, html, selection }. `html` is the visual page of that source, or null when it must be drawn again.
// An undo entry is the state before a step, with the `pane` it was made in and the change that it made to the project's
// root file, if any: { path, before, after }.
const LIMIT = 100;
const BYTES = 32 * 1024 * 1024;
const PROJECT_BYTES = 64 * 1024 * 1024;

export function createHistory(source) {
  return {
    undo: [], redo: [],
    now: { source, html: null, selection: null },
    // The text that this history last saw in the file. `now.source` can be the exact original of the same page.
    seen: source,
    root: null, // The visual page while it is on the screen.
    group: null, rootChange: null, restoring: false,
  };
}

const isHigh = code => code >= 0xd800 && code < 0xdc00;
const isLow = code => code >= 0xdc00 && code < 0xe000;

// The one stretch of text that differs: `removed` at `start` became `inserted`.
export function editOf(before, after) {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  if (start && isHigh(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < most - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end && isLow(before.charCodeAt(before.length - end))) end--;
  return { start, removed: before.slice(start, before.length - end), inserted: after.slice(start, after.length - end) };
}
const apply = (edit, text) => text.slice(0, edit.start) + edit.inserted + text.slice(edit.start + edit.removed.length);

// Where to put the caret in `after` to show what changed. The visual page rewrites blank space, which says nothing.
export function placeOfChange(before, after) {
  const words = text => text.replace(/\s+/g, '');
  const { start, inserted } = editOf(words(before), words(after));
  let left = start + inserted.length;
  if (words(before) === words(after)) {
    const edit = editOf(before, after);
    return edit.start + edit.inserted.length;
  }
  let at = 0;
  while (left && at < after.length) if (/\S/.test(after[at++])) left--;
  return at;
}

// `edit` was made after `step`. The same edit in the text from before the step, or null when the two touch the same text.
function carry(edit, step) {
  if (edit.start + edit.removed.length <= step.start) return edit;
  if (edit.start < step.start + step.inserted.length) return null;
  return { ...edit, start: edit.start + step.removed.length - step.inserted.length };
}

const linesOf = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// The lines that differ, as places { start, end } in `before` and their new `text`. A line that occurs once in both texts
// keeps the changes before and after it apart.
function changesOf(before, after) {
  const { start, removed, inserted } = editOf(before, after);
  const first = before.slice(0, start).lastIndexOf('\n') + 1;
  const last = start + removed.length;
  const whole = [before.slice(0, last), after.slice(0, start + inserted.length)].every(text => !text || text.endsWith('\n'));
  const end = whole ? last : before.indexOf('\n', last) + 1 || before.length;
  const [old, next] = [before.slice(first, end), after.slice(first, end + after.length - before.length)].map(linesOf);
  const [inOld, inNext] = [old, next].map(lines => {
    const places = new Map();
    lines.forEach((line, i) => places.set(line, places.has(line) ? -1 : i));
    return places;
  });
  const changes = [];
  let [from, at, text] = [0, first, ''];
  const upTo = to => {
    const length = old.slice(from, to).join('').length;
    if (length || text) changes.push({ start: at, end: at + length, text });
    at += length + (old[to]?.length ?? 0);
    [from, text] = [to + 1, ''];
  };
  for (const line of next) {
    const place = inOld.get(line) ?? -1;
    if (place >= from && inNext.get(line) >= 0) upTo(place);
    else text += line;
  }
  upTo(old.length);
  return changes;
}

// Makes two changes to `base` in one text: the ones that gave `mine` and the ones that gave `theirs`. Where they touch the
// same text, theirs stays.
function merge(base, mine, theirs) {
  const changes = [mine, theirs].flatMap((text, side) => changesOf(base, text).map(change => ({ ...change, side })))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let merged = '';
  let at = 0;
  for (let i = 0; i < changes.length;) {
    let { start, end } = changes[i];
    const texts = ['', ''];
    const ends = [start, start];
    for (; i < changes.length && (changes[i].start < end || changes[i].end === start); i++) {
      const { side } = changes[i];
      texts[side] += base.slice(ends[side], changes[i].start) + changes[i].text;
      ends[side] = changes[i].end;
      end = Math.max(end, changes[i].end);
    }
    const [own, other] = texts.map((text, side) => text + base.slice(ends[side], end));
    const old = base.slice(start, end);
    const edit = carry(editOf(old, other), editOf(own, old));
    // Two files can each add the same package.
    const added = !old && other.includes(own);
    merged += base.slice(at, start) + (edit && !added ? apply(edit, own) : other);
    at = end;
  }
  return merged + base.slice(at);
}

// The page shows only the body of a document.
function samePage(a, b) {
  const [from, to] = [a, b].map(text => text.indexOf('\\begin{document}'));
  return from >= 0 && to >= 0 && a.slice(from) === b.slice(to);
}

const size = entry => (entry.source.length + (entry.html?.length ?? 0) +
  (entry.rootChange ? entry.rootChange.before.length + entry.rootChange.after.length : 0)) * 2;

function trim(h) {
  let bytes = [...h.undo, ...h.redo].reduce((sum, entry) => sum + size(entry), 0);
  while (h.undo.length && (h.undo.length > LIMIT || bytes > BYTES)) bytes -= size(h.undo.shift());
  while (h.redo.length && bytes > BYTES) bytes -= size(h.redo.shift());
}

// Two changes to the root file that follow each other are one.
export function joinRootChanges(first, second) {
  if (!first || !second) return first || second || null;
  return first.path === second.path && first.after === second.before ? { ...second, before: first.before } : second;
}

// `continues` adds to the last step instead of starting one.
export function record(h, next, { pane, group = null, continues = false, rootChange = null }) {
  if (!continues || !h.undo.length) h.undo.push({ ...h.now, pane, rootChange: null });
  const step = h.undo.at(-1);
  step.rootChange = joinRootChanges(step.rootChange, joinRootChanges(h.rootChange, rootChange));
  Object.assign(h, { redo: [], now: next, seen: next.source, group, rootChange: null });
  trim(h);
}

// Typing or deleting in one place without a pause is one step, up to the end of the line.
export function recordTyping(h, source, inputType, caret, time = Date.now()) {
  const shown = text => text.replace(/\r\n?/g, '\n');
  const [before, after] = [shown(h.seen), shown(source)];
  const edit = editOf(before, after);
  const kind = inputType === 'insertText' || inputType === 'insertCompositionText' ? 'insert'
    : /^deleteContent(?:Backward|Forward)$/.test(inputType ?? '') ? inputType : null;
  const last = h.group;
  const continues = Boolean(kind) && last?.kind === kind && last.pane === 'source' && time - last.time < 1000 &&
    (kind !== 'insert' || (!edit.removed && !edit.inserted.includes('\n'))) &&
    last.caret === (kind === 'deleteContentForward' ? caret : caret - (after.length - before.length));
  record(h, { source, html: null, selection: h.now.selection }, { pane: 'source', continues, group: kind && { kind, pane: 'source', time, caret } });
}

// The text after the stack changed from `before` to `after`. Makes that change in every state of the stack.
function rebase(stack, before, after) {
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i];
    const source = merge(before, entry.source, after);
    const gone = source === after && entry.source !== before && !entry.rootChange;
    if (!samePage(entry.source, source)) entry.html = null;
    [before, after, entry.source] = [entry.source, source, source];
    if (gone) stack.splice(i, 1);
  }
}

// Something else changed the file. Older steps move along with that change, so undo keeps it. What a step did to the same
// text is forgotten.
export function absorb(h, source) {
  if (source === h.seen) return;
  const now = merge(h.seen, h.now.source, source);
  for (const stack of [h.undo, h.redo]) rebase(stack, h.now.source, now);
  Object.assign(h, { now: { source, html: null, selection: null }, seen: source, group: null, rootChange: null });
  trim(h);
}

// Moves one step and returns the state to show. Steps that would no longer change anything are dropped on the way.
export function travel(h, direction, selection, changes) {
  const [from, to] = direction === 'undo' ? [h.undo, h.redo] : [h.redo, h.undo];
  for (let entry; (entry = from.pop());) {
    if (!changes(entry)) continue;
    to.push({ ...h.now, selection: selection ?? h.now.selection, pane: entry.pane, rootChange: entry.rootChange });
    const { source, html } = entry;
    Object.assign(h, { now: { source, html, selection: entry.selection }, seen: source, group: null, rootChange: null });
    trim(h);
    return entry;
  }
  return null;
}

// The step that was just taken back leaves something behind that other files need: `source` instead of the text of
// `entry`. The steps before it keep that too.
export function amend(h, entry, source) {
  if (source === entry.source) return;
  rebase(h.undo, entry.source, source);
  if (!samePage(entry.source, source)) entry.html = h.now.html = null;
  entry.source = h.now.source = h.seen = source;
  trim(h);
}

// Makes the change `from` -> `to` in `text`, which can have changed elsewhere since. Null when nothing of it is left to make.
export function replay(text, from, to) {
  const next = merge(from, to, text);
  return next === text ? null : next;
}

// The histories of a project by path, the last opened file at the end.
export function openHistory(histories, path, source) {
  const h = histories.get(path) ?? createHistory(source);
  histories.delete(path);
  histories.set(path, h);
  const bytes = item => [...item.undo, ...item.redo].reduce((sum, entry) => sum + size(entry), 0);
  let total = [...histories.values()].reduce((sum, item) => sum + bytes(item), 0);
  for (const [other, item] of histories) {
    if (total <= PROJECT_BYTES || other === path) break;
    total -= bytes(item);
    histories.delete(other);
  }
  return h;
}

// `renamed` has the new path of each file by its old one. They move together, because a new path can be an old one too.
export function renameHistories(histories, renamed) {
  const entries = [...histories].map(([path, h]) => [renamed.get(path) ?? path, h]);
  histories.clear();
  for (const [path, h] of entries) {
    histories.set(path, h);
    for (const { rootChange } of [...h.undo, ...h.redo]) if (rootChange) rootChange.path = renamed.get(rootChange.path) ?? rootChange.path;
  }
}
