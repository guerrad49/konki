import { CATEGORIES, STORAGE_KEY, TIME_ZONE } from './constants.js';

export function createEmptyState() {
  return { shows: [], watched: {}, tz: TIME_ZONE };
}

function normalizeTimeZone(rawTz) {
  return rawTz === 'local' ? 'local' : TIME_ZONE;
}

function normalizeShow(rawShow) {
  if (!rawShow || typeof rawShow !== 'object' || Array.isArray(rawShow)) {
    return null;
  }
  const cat =
    typeof rawShow.cat === 'string' && CATEGORIES.includes(rawShow.cat)
      ? rawShow.cat
      : 'Other';
  const show = {
    id: rawShow.id,
    name: typeof rawShow.name === 'string' ? rawShow.name : String(rawShow.name ?? ''),
    cat,
  };
  if (rawShow.alias !== undefined && rawShow.alias !== null && rawShow.alias !== '') {
    show.alias = String(rawShow.alias);
  }
  if (rawShow.catM !== undefined) {
    show.catM = Boolean(rawShow.catM);
  }
  if (rawShow.svc !== undefined) {
    show.svc = String(rawShow.svc ?? '');
  }
  if (rawShow.svcM !== undefined) {
    show.svcM = Boolean(rawShow.svcM);
  }
  if (rawShow.status !== undefined) {
    show.status = String(rawShow.status ?? '');
  }
  if (rawShow.eps !== undefined) {
    show.eps = Array.isArray(rawShow.eps) ? rawShow.eps : [];
  }
  if (rawShow.at !== undefined) {
    show.at = rawShow.at;
  }
  return show;
}

function normalizeWatched(rawWatched) {
  if (!rawWatched || typeof rawWatched !== 'object' || Array.isArray(rawWatched)) {
    return {};
  }
  const watched = {};
  for (const [showId, entries] of Object.entries(rawWatched)) {
    if (Array.isArray(entries)) {
      const cleaned = entries
        .filter((entry) => entry !== null && entry !== undefined)
        .map((entry) => String(entry));
      watched[showId] = [...new Set(cleaned)];
    } else {
      watched[showId] = [];
    }
  }
  return watched;
}

export function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.shows)) {
    throw new Error('Invalid state: expected an object with a shows array.');
  }
  const shows = raw.shows.map(normalizeShow).filter(Boolean);
  const watched = normalizeWatched(raw.watched);
  const tz = normalizeTimeZone(raw.tz);
  return { shows, watched, tz };
}

export function loadState(storage = globalThis.localStorage) {
  if (!storage) {
    return createEmptyState();
  }
  try {
    const rawText = storage.getItem(STORAGE_KEY);
    if (!rawText) {
      return createEmptyState();
    }
    return normalizeState(JSON.parse(rawText));
  } catch {
    return createEmptyState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function buildBackupFile(state, now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const dateStamp = date.toISOString().slice(0, 10);
  return {
    filename: `konki-backup-${dateStamp}.json`,
    content: JSON.stringify(state, null, 1),
    mimeType: 'application/json',
  };
}
