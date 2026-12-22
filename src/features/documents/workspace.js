export const VERSION_LIMIT = 20;
export const DEFAULT_NAME = 'Untitled';
export const DRAFT_VERSION = 'draft';
const AUTO_VERSION_LIMIT = 10;
const CHECKPOINT_INTERVAL = 30_000;
const schema = 1;
const invalidName = /[\\/:*?"<>|\p{Cc}\p{Bidi_Control}\uD800-\uDFFF]|[. ]$/u;
const reservedName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\s*\.|$)/i;

export function documentName(input) {
  if (typeof input !== 'string') return null;
  const name = input.trim().replace(/(?:\s*\.tex)+$/i, '').trimEnd();
  if (!name || invalidName.test(name) || reservedName.test(name) ||
      name.length > 120 || new TextEncoder().encode(name).length > 251) return null;
  return name;
}

export function downloadName(name, extension) {
  return `${name}.${extension}`;
}

export function emptyWorkspace() {
  return { schema, revision: 0, enabled: true, draft: null, versions: [] };
}

const sameDoc = (a, b) => a?.name === b?.name && a?.source === b?.source;
const validDoc = (doc) => doc && typeof doc.source === 'string' && documentName(doc.name) === doc.name;

export function readWorkspace(value) {
  if (value === undefined) return emptyWorkspace();
  const validEntry = (entry) => entry && validDoc(entry.doc) && Number.isFinite(entry.at) && Math.abs(entry.at) <= 8.64e15;
  const validVersion = (entry, i) => validEntry(entry) && Number.isSafeInteger(entry.id) &&
    entry.id > 0 && entry.id <= value.revision && (i === 0 || value.versions[i - 1].id > entry.id);
  if (!value || value.schema !== schema || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      typeof value.enabled !== 'boolean' || (value.draft !== null && (!value.enabled || !validEntry(value.draft))) ||
      !Array.isArray(value.versions) || value.versions.length > VERSION_LIMIT || !value.versions.every(validVersion)) {
    throw new Error('Unrecognized document storage record.');
  }
  return value;
}

export function reviseWorkspace(workspace, action, at) {
  const { enabled, draft, versions } = workspace;
  let revision = workspace.revision;
  let history = versions;
  const addVersion = (doc, { timestamp = at, automatic = false, periodic = false, keep = [] } = {}) => {
    if (!doc) return;
    if (automatic && !periodic) {
      const existing = history.find((entry) => sameDoc(entry.doc, doc));
      if (existing) return existing.id;
    }
    if (automatic && periodic && sameDoc(history.find((entry) => entry.kind === 'autosave')?.doc, doc)) return;
    if (!automatic && sameDoc(history[0]?.doc, doc) && history[0].kind !== 'autosave') return history[0].id;
    const entry = { id: revision + 1, at: timestamp, doc, ...(automatic ? { kind: 'autosave' } : {}) };
    const nextHistory = [entry, ...history];
    if (nextHistory.length > VERSION_LIMIT || nextHistory.filter((item) => item.kind === 'autosave').length > AUTO_VERSION_LIMIT) {
      const eligible = (item) => item !== entry && !keep.includes(item.id);
      const autoIndex = nextHistory.findLastIndex((item) => eligible(item) && item.kind === 'autosave');
      if (periodic && autoIndex === -1) return;
      nextHistory.splice(autoIndex === -1 ? nextHistory.findLastIndex(eligible) : autoIndex, 1);
    }
    revision = entry.id;
    history = nextHistory;
    return entry.id;
  };
  const archiveDraft = (options) => addVersion(draft?.doc, { timestamp: draft?.at, automatic: true, ...options });
  const next = (changes) => ({ ...workspace, revision: Math.max(workspace.revision + 1, revision), versions: history, ...changes });
  switch (action.type) {
    case 'draft': {
      if (!enabled || sameDoc(draft?.doc, action.doc)) return workspace;
      const lastCheckpoint = versions.find((entry) => entry.kind === 'autosave');
      if (draft && (!lastCheckpoint || draft.at < lastCheckpoint.at || draft.at - lastCheckpoint.at >= CHECKPOINT_INTERVAL)) {
        archiveDraft({ periodic: true });
      }
      return next({ draft: { at, doc: action.doc } });
    }
    case 'decline':
      if (!draft) return workspace;
      archiveDraft();
      return next({ draft: action.currentChanged ? { at, doc: action.doc } : null });
    case 'recover':
      if (!draft || !action.currentChanged) return workspace;
      addVersion(action.doc);
      return history === versions ? workspace : next();
    case 'toggle':
      if (enabled === action.enabled) return workspace;
      if (action.enabled) return next({ enabled: true, draft: action.doc ? { at, doc: action.doc } : null });
      archiveDraft();
      return next({ enabled: false, draft: null });
    case 'snapshot':
      addVersion(action.doc);
      return history === versions ? workspace : next();
    case 'restore': {
      const selected = action.id === DRAFT_VERSION ? (draft && (action.selectedDraft || draft)) : versions.find((entry) => entry.id === action.id);
      if (!selected) return workspace;
      const keep = [selected.id];
      if (!sameDoc(draft?.doc, selected.doc) && !sameDoc(draft?.doc, action.doc)) {
        keep.push(archiveDraft({ keep }));
      }
      if (!sameDoc(action.doc, selected.doc)) addVersion(action.doc, { keep });
      if (history === versions && (!enabled || sameDoc(draft?.doc, selected.doc))) return workspace;
      return next({ draft: enabled ? { at, doc: selected.doc } : null });
    }
    case 'switch': {
      const archived = !sameDoc(draft?.doc, action.previous) && !sameDoc(draft?.doc, action.doc) ? archiveDraft() : undefined;
      addVersion(action.previous, { keep: [archived] });
      return next({ draft: enabled ? { at, doc: action.doc } : null });
    }
    default:
      return workspace;
  }
}
