import { initApp } from '../src/app.js';
import { STORAGE_KEY } from '../src/constants.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

function createMockElement(id = '', tagName = 'DIV') {
  const listeners = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName,
    dataset: {},
    textContent: '',
    value: '',
    checked: false,
    open: false,
    scrollTop: 0,
    _innerHTML: '',
    _innerHTMLSets: 0,
    _childrenById: new Map(),
    _epList: null,
    classList: {
      toggle(cls, force) {
        const on = force !== undefined ? Boolean(force) : !classes.has(cls);
        if (on) {
          classes.add(cls);
        } else {
          classes.delete(cls);
        }
        return on;
      },
      contains(cls) {
        return classes.has(cls);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const fns = listeners.get(type);
      if (!fns) {
        return [];
      }
      return [...fns].map((fn) => fn(event));
    },
    showModal() {
      this.open = true;
    },
    close() {
      if (!this.open) {
        return;
      }
      this.open = false;
      this.dispatch('close', { target: this });
    },
    querySelector(selector) {
      if (selector === '.ep-list') {
        return this._epList;
      }
      return null;
    },
    click() {},
    remove() {},
    appendChild() {},
  };

  Object.defineProperty(el, 'innerHTML', {
    get() {
      return this._innerHTML;
    },
    set(html) {
      this._innerHTML = String(html);
      this._innerHTMLSets += 1;
      this._childrenById.clear();
      if (this._innerHTML.includes('id="q"')) {
        this._childrenById.set('q', createMockElement('q', 'INPUT'));
      }
      if (this._innerHTML.includes('id="search-results"')) {
        this._childrenById.set(
          'search-results',
          createMockElement('search-results', 'DIV')
        );
      }
      if (this._innerHTML.includes('id="fi"')) {
        this._childrenById.set('fi', createMockElement('fi', 'INPUT'));
      }
      if (this._innerHTML.includes('class="ep-list"')) {
        this._epList = createMockElement('', 'DIV');
      } else {
        this._epList = null;
      }
    },
  });

  return el;
}

function createMockDocument() {
  const listeners = new Map();
  const ttl = createMockElement('ttl', 'H1');
  const st = createMockElement('st', 'DIV');
  const upd = createMockElement('upd', 'DIV');
  upd.hidden = true;
  const v = createMockElement('v', 'DIV');
  const dlg = createMockElement('dlg', 'DIALOG');
  const body = createMockElement('body', 'BODY');
  const navButtons = ['week', 'shows', 'set'].map((tab) => {
    const btn = createMockElement('', 'BUTTON');
    btn.dataset.t = tab;
    return btn;
  });
  const roots = new Map([
    ['ttl', ttl],
    ['st', st],
    ['upd', upd],
    ['v', v],
    ['dlg', dlg],
  ]);

  return {
    body,
    ttl,
    st,
    upd,
    v,
    dlg,
    navButtons,
    getElementById(id) {
      if (roots.has(id)) {
        return roots.get(id);
      }
      return v._childrenById.get(id) || dlg._childrenById.get(id) || null;
    },
    querySelectorAll(selector) {
      if (selector === 'nav button') {
        return navButtons;
      }
      return [];
    },
    createElement(tag) {
      return createMockElement('', tag.toUpperCase());
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    async dispatch(type, event) {
      const fns = listeners.get(type);
      if (!fns) {
        return;
      }
      for (const fn of [...fns]) {
        await fn(event);
      }
    },
  };
}

function createMemoryStorage(initialState) {
  const store = new Map();
  if (initialState) {
    store.set(STORAGE_KEY, JSON.stringify(initialState));
  }
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
  };
}

function createFakeTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeoutFn(fn) {
      const id = nextId;
      nextId += 1;
      tasks.set(id, fn);
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    async runAll() {
      const queued = [...tasks.entries()];
      tasks.clear();
      for (const [, fn] of queued) {
        fn();
      }
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

function makeTarget(props = {}) {
  const { matches = {}, ...rest } = props;
  return {
    dataset: {},
    ...rest,
    closest(selector) {
      return matches[selector] || null;
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('search updates only #search-results, keeps #q, aborts prior & ignores stale', async () => {
  const doc = createMockDocument();
  const timers = createFakeTimers();
  const pending = [];

  const fetchImpl = (url, opts) => {
    const def = deferred();
    pending.push({ url, signal: opts?.signal, def });
    return def.promise;
  };

  const app = initApp({
    document: doc,
    storage: createMemoryStorage(),
    fetchImpl,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    registerSw: false,
    autoRefresh: false,
  });

  const inputBefore = doc.getElementById('q');
  const viewSetsBefore = doc.v._innerHTMLSets;
  assert(inputBefore, 'shows view should render #q initially');

  // First query: "an"
  await doc.dispatch('input', { target: { id: 'q', value: 'an' } });
  assertEqual(doc.getElementById('q'), inputBefore, '#q must not be replaced');
  assertEqual(doc.v._innerHTMLSets, viewSetsBefore, '#v must not re-render');
  assert(doc.getElementById('search-results').innerHTML.includes('Searching…'));

  await timers.runAll();
  assertEqual(pending.length, 1);
  const firstReq = pending[0];
  assertEqual(firstReq.signal.aborted, false);

  // Second query: "andor" aborts first in-flight request
  await doc.dispatch('input', { target: { id: 'q', value: 'andor' } });
  assertEqual(firstReq.signal.aborted, true, 'prior request must be aborted');
  assertEqual(doc.getElementById('q'), inputBefore, '#q stays mounted across typing');
  assertEqual(doc.v._innerHTMLSets, viewSetsBefore, '#v stays untouched');

  await timers.runAll();
  assertEqual(pending.length, 2);
  const secondReq = pending[1];

  // Second request resolves with "Andor"
  secondReq.def.resolve({
    ok: true,
    status: 200,
    async json() {
      return [{ show: { id: 101, name: 'Andor', genres: ['Sci-Fi'] } }];
    },
  });
  await flushMicrotasks();
  assert(doc.getElementById('search-results').innerHTML.includes('Andor'));

  // Stale first request resolves later with "Stale Show" -> must be ignored
  firstReq.def.resolve({
    ok: true,
    status: 200,
    async json() {
      return [{ show: { id: 999, name: 'Stale Show', genres: [] } }];
    },
  });
  await flushMicrotasks();
  const resultsHtml = doc.getElementById('search-results').innerHTML;
  assert(resultsHtml.includes('Andor'), 'fresh result should remain');
  assert(!resultsHtml.includes('Stale Show'), 'stale response must be ignored');

  app.destroy();
});

test('clicking already-tracked search result opens detail dialog without duplicating', async () => {
  const doc = createMockDocument();
  const timers = createFakeTimers();
  const initial = {
    shows: [{ id: 5, name: 'Frieren', cat: 'Anime', eps: [] }],
    watched: {},
  };

  const app = initApp({
    document: doc,
    storage: createMemoryStorage(initial),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return [{ show: { id: 5, name: 'Frieren', genres: ['Anime'] } }];
      },
    }),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    registerSw: false,
    autoRefresh: false,
  });

  app.setView('shows');
  await doc.dispatch('input', { target: { id: 'q', value: 'frieren' } });
  await timers.runAll();

  const row = { dataset: { add: '5' } };
  await doc.dispatch('click', { target: makeTarget({ matches: { '[data-add]': row } }) });

  assertEqual(app.getState().shows.length, 1, 'should not duplicate show');
  assertEqual(doc.dlg.open, true, 'should open detail dialog');
  assertEqual(app.getOpenShowId(), '5');

  app.destroy();
});

test('toggling watched in open detail dialog preserves .ep-list scrollTop', async () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const doc = createMockDocument();
  const initial = {
    shows: [
      {
        id: 7,
        name: 'Severance',
        cat: 'Drama',
        eps: [
          { s: 1, e: 1, n: 'Ep 1', t: now - 100000 },
          { s: 1, e: 2, n: 'Ep 2', t: now - 50000 },
        ],
      },
    ],
    watched: {},
  };

  const app = initApp({
    document: doc,
    storage: createMemoryStorage(initial),
    nowFn: () => now,
    registerSw: false,
    autoRefresh: false,
  });

  app.openDetail(7);
  const firstList = doc.dlg.querySelector('.ep-list');
  assert(firstList, 'dialog should render .ep-list');
  firstList.scrollTop = 240;

  await doc.dispatch('change', {
    target: { dataset: { w: '7|1-1' }, checked: true },
  });

  const nextList = doc.dlg.querySelector('.ep-list');
  assert(nextList !== firstList, 'dialog re-rendered');
  assertEqual(nextList.scrollTop, 240, 'scrollTop must be preserved');
  assertDeepEqual(app.getState().watched['7'], ['1-1']);

  app.destroy();
});

test('clicking dialog backdrop closes dialog while interior clicks keep it open', async () => {
  const doc = createMockDocument();
  const app = initApp({
    document: doc,
    storage: createMemoryStorage({
      shows: [{ id: 8, name: 'Andor', cat: 'Sci-Fi & Fantasy', eps: [] }],
      watched: {},
    }),
    registerSw: false,
    autoRefresh: false,
  });

  app.openDetail(8);
  assertEqual(doc.dlg.open, true);

  // Clicking an inner element does not close
  await doc.dispatch('click', { target: makeTarget({ id: 'inner' }) });
  assertEqual(doc.dlg.open, true);

  // Clicking the dialog element itself (backdrop) closes it
  await doc.dispatch('click', { target: doc.dlg });
  assertEqual(doc.dlg.open, false);
  assertEqual(app.getOpenShowId(), null);

  app.destroy();
});

test('refreshAll reports full success, partial failure, and total failure in status', async () => {
  const doc = createMockDocument();
  let mode = 'success';
  const fetchImpl = async (url) => {
    if (mode === 'all-fail') {
      return { ok: false, status: 503, async json() { return {}; } };
    }
    if (mode === 'partial' && url.includes('/shows/2?')) {
      return { ok: false, status: 500, async json() { return {}; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { name: 'Show', status: 'Running', genres: ['Drama'], _embedded: { episodes: [] } };
      },
    };
  };

  const app = initApp({
    document: doc,
    storage: createMemoryStorage({
      shows: [
        { id: 1, name: 'One', cat: 'Drama' },
        { id: 2, name: 'Two', cat: 'Drama' },
      ],
      watched: {},
    }),
    fetchImpl,
    nowFn: () => Date.parse('2026-04-10T15:30:00Z'),
    registerSw: false,
    autoRefresh: false,
  });

  await app.refreshAll();
  assert(doc.st.textContent.startsWith('Updated '), `got: ${doc.st.textContent}`);
  assert(!doc.st.textContent.includes('failed'));

  mode = 'partial';
  await app.refreshAll();
  assertEqual(doc.st.textContent, 'Updated 1/2 (1 failed)');

  mode = 'all-fail';
  await app.refreshAll();
  assert(
    doc.st.textContent.startsWith('Update failed: '),
    `got: ${doc.st.textContent}`
  );

  app.destroy();
});

test('backup import validates JSON and always resets fileInput.value', async () => {
  const doc = createMockDocument();
  const storage = createMemoryStorage({
    shows: [{ id: 1, name: 'Original', cat: 'Drama' }],
    watched: {},
  });

  const app = initApp({
    document: doc,
    storage,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          name: 'Imported',
          status: 'Running',
          genres: ['Drama'],
          _embedded: { episodes: [] },
        };
      },
    }),
    registerSw: false,
    autoRefresh: false,
  });

  // Invalid JSON file
  const badInput = {
    id: 'fi',
    value: 'C:\\fakepath\\broken.json',
    files: [new File(['{bad json'], 'broken.json', { type: 'application/json' })],
  };
  await doc.dispatch('change', { target: badInput });
  assertEqual(doc.st.textContent, 'That file is not a valid backup.');
  assertEqual(badInput.value, '', 'must reset value on invalid JSON');
  assertEqual(app.getState().shows[0].name, 'Original');

  // Valid JSON but invalid schema
  const badSchemaInput = {
    id: 'fi',
    value: 'C:\\fakepath\\wrong.json',
    files: [new File([JSON.stringify({ nope: true })], 'wrong.json')],
  };
  await doc.dispatch('change', { target: badSchemaInput });
  assertEqual(doc.st.textContent, 'That file is not a valid backup.');
  assertEqual(badSchemaInput.value, '', 'must reset value on invalid schema');

  // Valid backup file
  const validBackup = {
    shows: [{ id: 2, name: 'Imported', cat: 'Anime' }],
    watched: { 2: ['1-1'] },
  };
  const goodInput = {
    id: 'fi',
    value: 'C:\\fakepath\\backup.json',
    files: [new File([JSON.stringify(validBackup)], 'backup.json')],
  };
  await doc.dispatch('change', { target: goodInput });
  assertEqual(goodInput.value, '', 'must reset value on valid backup');
  assertEqual(app.getState().shows.length, 1);
  assertEqual(app.getState().shows[0].id, 2);
  assertDeepEqual(app.getState().watched, { 2: ['1-1'] });

  app.destroy();
});

test('mark season watched marks only aired episodes in that season and keeps scroll', async () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const doc = createMockDocument();
  const app = initApp({
    document: doc,
    storage: createMemoryStorage({
      shows: [
        {
          id: 9,
          name: 'Multi',
          cat: 'Drama',
          eps: [
            { s: 1, e: 1, n: 'S1E1', t: now - 200000 },
            { s: 1, e: 2, n: 'S1E2', t: now - 150000 },
            { s: 2, e: 1, n: 'S2E1', t: now - 50000 },
            { s: 2, e: 2, n: 'S2E2', t: now + 50000 },
          ],
        },
      ],
      watched: {},
    }),
    nowFn: () => now,
    registerSw: false,
    autoRefresh: false,
  });

  app.openDetail(9);
  doc.dlg.querySelector('.ep-list').scrollTop = 180;

  const btn = { dataset: { ms: '2' } };
  await doc.dispatch('click', {
    target: makeTarget({ matches: { '[data-ms]': btn } }),
  });

  assertDeepEqual(app.getState().watched['9'], ['2-1']);
  assertEqual(doc.dlg.querySelector('.ep-list').scrollTop, 180);

  app.destroy();
});

test('copy backup uses clipboard API and reports success or failure', async () => {
  const doc = createMockDocument();
  let copiedText = '';
  let failCopy = false;
  const nav = {
    clipboard: {
      async writeText(text) {
        if (failCopy) {
          throw new Error('denied');
        }
        copiedText = text;
      },
    },
  };
  const app = initApp({
    document: doc,
    navigator: nav,
    storage: createMemoryStorage({
      shows: [{ id: 3, name: 'Frieren', cat: 'Anime', eps: [] }],
      watched: { 3: ['1-1'] },
    }),
    registerSw: false,
    autoRefresh: false,
  });

  await doc.dispatch('click', { target: makeTarget({ id: 'cp' }) });
  assertEqual(doc.st.textContent, 'Backup copied to clipboard');
  assertEqual(JSON.parse(copiedText).shows[0].name, 'Frieren');

  failCopy = true;
  await doc.dispatch('click', { target: makeTarget({ id: 'cp' }) });
  assertEqual(doc.st.textContent, 'Could not copy backup to clipboard.');

  app.destroy();
});

test('timezone toggle updates state and persists across renders', async () => {
  const doc = createMockDocument();
  const storage = createMemoryStorage({
    shows: [{ id: 1, name: 'Show', cat: 'Drama', eps: [] }],
    watched: {},
  });
  const app = initApp({
    document: doc,
    storage,
    registerSw: false,
    autoRefresh: false,
  });

  app.setView('set');
  await doc.dispatch('change', { target: { id: 'tz', value: 'local' } });
  assertEqual(app.getState().tz, 'local');
  assertEqual(JSON.parse(storage.getItem(STORAGE_KEY)).tz, 'local');
  assert(doc.v.innerHTML.includes('value="local" selected'));

  await doc.dispatch('change', { target: { id: 'tz', value: 'America/New_York' } });
  assertEqual(app.getState().tz, 'America/New_York');

  app.destroy();
});

test('sw controllerchange shows reload banner only after prior controller', async () => {
  const doc = createMockDocument();
  const swListeners = new Map();
  let reloaded = false;
  const sw = {
    controller: { state: 'activated' },
    async register() {},
    addEventListener(type, fn) {
      swListeners.set(type, fn);
    },
    removeEventListener(type) {
      swListeners.delete(type);
    },
  };

  const app = initApp({
    document: doc,
    navigator: { serviceWorker: sw },
    storage: createMemoryStorage(),
    reloadFn: () => {
      reloaded = true;
    },
    registerSw: true,
    autoRefresh: false,
  });

  assertEqual(doc.upd.hidden, true);
  swListeners.get('controllerchange')();
  assertEqual(doc.upd.hidden, false);
  assert(doc.upd.innerHTML.includes('id="rl"'));

  await doc.dispatch('click', { target: makeTarget({ id: 'rl' }) });
  assertEqual(reloaded, true);

  app.destroy();
  assertEqual(swListeners.size, 0, 'destroy should clean up controllerchange listener');

  // Fresh install (no prior controller) must not show reload banner
  const freshDoc = createMockDocument();
  const freshListeners = new Map();
  const freshApp = initApp({
    document: freshDoc,
    navigator: {
      serviceWorker: {
        controller: null,
        async register() {},
        addEventListener(type, fn) {
          freshListeners.set(type, fn);
        },
        removeEventListener(type) {
          freshListeners.delete(type);
        },
      },
    },
    storage: createMemoryStorage(),
    registerSw: true,
    autoRefresh: false,
  });
  freshListeners.get('controllerchange')();
  assertEqual(freshDoc.upd.hidden, true);
  freshApp.destroy();
});
