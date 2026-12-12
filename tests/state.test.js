import { STORAGE_KEY, TIME_ZONE } from '../src/constants.js';
import {
  buildBackupFile,
  createEmptyState,
  loadState,
  normalizeState,
  saveState,
} from '../src/state.js';
import {
  assert,
  assertDeepEqual,
  assertEqual,
  assertThrows,
  test,
} from './harness.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    _map: map,
  };
}

test('createEmptyState returns fresh empty structure', () => {
  const first = createEmptyState();
  const second = createEmptyState();
  assertDeepEqual(first, { shows: [], watched: {}, tz: TIME_ZONE });
  assert(first !== second, 'should return a new object each time');
  assert(first.shows !== second.shows, 'shows array should be fresh');
});

test('normalizeState handles missing watched and cleans show entries', () => {
  const normalized = normalizeState({
    shows: [
      {
        id: 42,
        name: 'Frieren',
        cat: 'Anime',
        alias: '',
        svc: 'Crunchyroll',
        svcM: 1,
        catM: 0,
        key: 'legacy-key',
        logo: 'https://example.com/old.png',
        eps: [{ s: 1, e: 1, n: 'Pilot', t: 1000 }],
      },
      null,
      'invalid-entry',
      { id: 99, name: 'Mystery', cat: '', eps: 'bad' },
      { id: 100, name: 'Legacy Cat', cat: 'Animation' },
    ],
  });

  assertDeepEqual(normalized.watched, {});
  assertEqual(normalized.shows.length, 3);
  assertDeepEqual(normalized.shows[0], {
    id: 42,
    name: 'Frieren',
    cat: 'Anime',
    svc: 'Crunchyroll',
    svcM: true,
    catM: false,
    eps: [{ s: 1, e: 1, n: 'Pilot', t: 1000 }],
  });
  assert(!('key' in normalized.shows[0]), 'should strip legacy key');
  assert(!('logo' in normalized.shows[0]), 'should strip legacy logo');
  assert(!('alias' in normalized.shows[0]), 'should strip empty alias');
  assertDeepEqual(normalized.shows[1], {
    id: 99,
    name: 'Mystery',
    cat: 'Other',
    eps: [],
  });
  assertEqual(normalized.shows[2].cat, 'Other', 'unknown category should map to Other');
});

test('normalizeState rejects invalid top-level shapes', () => {
  assertThrows(() => normalizeState(null), /Invalid state/);
  assertThrows(() => normalizeState([]), /Invalid state/);
  assertThrows(() => normalizeState({}), /Invalid state/);
  assertThrows(() => normalizeState({ shows: 'not-array' }), /Invalid state/);
});

test('normalizeState sanitizes watched map and non-array entries', () => {
  const normalized = normalizeState({
    shows: [],
    watched: {
      10: ['1-1', '1-1', 2, null, undefined],
      20: 'not-an-array',
      30: { a: 1 },
    },
  });
  assertDeepEqual(normalized.watched, {
    10: ['1-1', '2'],
    20: [],
    30: [],
  });
});

test('normalizeState preserves local tz and defaults invalid tz to Eastern', () => {
  assertEqual(normalizeState({ shows: [], tz: 'local' }).tz, 'local');
  assertEqual(normalizeState({ shows: [], tz: 'America/New_York' }).tz, TIME_ZONE);
  assertEqual(normalizeState({ shows: [], tz: 'Mars/Phobos' }).tz, TIME_ZONE);
  assertEqual(normalizeState({ shows: [] }).tz, TIME_ZONE);
});

test('loadState handles empty, valid, and corrupt storage', () => {
  const empty = { shows: [], watched: {}, tz: TIME_ZONE };
  assertDeepEqual(loadState(null), empty);

  const emptyStore = createMemoryStorage();
  assertDeepEqual(loadState(emptyStore), empty);

  const validStore = createMemoryStorage({
    [STORAGE_KEY]: JSON.stringify({
      shows: [{ id: 1, name: 'Andor', cat: 'Sci-Fi & Fantasy', key: 'old' }],
      watched: { 1: ['1-1'] },
      tz: 'local',
    }),
  });
  const loaded = loadState(validStore);
  assertEqual(loaded.shows.length, 1);
  assertEqual(loaded.shows[0].name, 'Andor');
  assert(!('key' in loaded.shows[0]), 'loadState should normalize legacy fields');
  assertDeepEqual(loaded.watched, { 1: ['1-1'] });
  assertEqual(loaded.tz, 'local');

  const corruptStore = createMemoryStorage({
    [STORAGE_KEY]: '{not valid json',
  });
  assertDeepEqual(loadState(corruptStore), empty);

  const badSchemaStore = createMemoryStorage({
    [STORAGE_KEY]: JSON.stringify({ shows: 123 }),
  });
  assertDeepEqual(loadState(badSchemaStore), empty);
});

test('saveState writes state and returns false on QuotaExceededError', () => {
  const store = createMemoryStorage();
  const state = { shows: [{ id: 7, name: 'Severance', cat: 'Drama' }], watched: {} };
  assertEqual(saveState(state, store), true);
  assertDeepEqual(JSON.parse(store.getItem(STORAGE_KEY)), state);

  assertEqual(saveState(state, null), false);

  const fullStorage = {
    setItem() {
      const err = new Error('Quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };
  assertEqual(saveState(state, fullStorage), false);
});

test('buildBackupFile creates dated json filename and content', () => {
  const state = { shows: [{ id: 1, name: 'Dandadan', cat: 'Anime' }], watched: { 1: ['1-1'] } };
  const backup = buildBackupFile(state, new Date('2026-04-09T18:30:00Z'));
  assertEqual(backup.filename, 'konki-backup-2026-04-09.json');
  assertEqual(backup.mimeType, 'application/json');
  assertDeepEqual(JSON.parse(backup.content), state);
});
