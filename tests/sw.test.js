import {
  assert,
  assertDeepEqual,
  assertEqual,
  readTextFile,
  test,
} from './harness.js';

function createMockCaches(initialCaches = {}) {
  const store = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    store.set(name, new Map(Object.entries(entries)));
  }

  function normalizeKey(request, ignoreSearch = false) {
    const raw = typeof request === 'string' ? request : request.url;
    if (!ignoreSearch) {
      return raw;
    }
    const idx = raw.indexOf('?');
    return idx >= 0 ? raw.slice(0, idx) : raw;
  }

  function wrapCache(map) {
    return {
      async addAll(assets) {
        for (const asset of assets) {
          map.set(asset, { url: asset, ok: true, type: 'basic', body: `cached:${asset}` });
        }
      },
      async put(request, response) {
        map.set(normalizeKey(request, false), response);
      },
      async match(request, opts = {}) {
        const key = normalizeKey(request, Boolean(opts.ignoreSearch));
        if (map.has(key)) {
          return map.get(key);
        }
        if (opts.ignoreSearch) {
          for (const [storedKey, val] of map.entries()) {
            if (normalizeKey(storedKey, true) === key) {
              return val;
            }
          }
        }
        return undefined;
      },
    };
  }

  return {
    _store: store,
    async open(name) {
      if (!store.has(name)) {
        store.set(name, new Map());
      }
      return wrapCache(store.get(name));
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name) {
      return store.delete(name);
    },
    async match(request, opts = {}) {
      for (const map of store.values()) {
        const hit = await wrapCache(map).match(request, opts);
        if (hit !== undefined) {
          return hit;
        }
      }
      return undefined;
    },
  };
}

async function loadServiceWorker({ fetchImpl, initialCaches } = {}) {
  const source = await readTextFile('sw.js');
  const listeners = new Map();
  const caches = createMockCaches(initialCaches);
  let skipWaitingCalled = false;
  let claimCalled = false;

  const selfMock = {
    location: { origin: 'https://konki.app' },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    async skipWaiting() {
      skipWaitingCalled = true;
    },
    clients: {
      async claim() {
        claimCalled = true;
      },
    },
  };

  const factory = new Function('self', 'caches', 'fetch', 'URL', source);
  factory(selfMock, caches, fetchImpl || (async () => { throw new Error('offline'); }), URL);

  return {
    listeners,
    caches,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClaimCalled: () => claimCalled,
  };
}

function makeResponse({ ok = true, status = 200, type = 'basic', body = 'ok' } = {}) {
  const res = {
    ok,
    status,
    type,
    body,
    cloned: false,
    clone() {
      this.cloned = true;
      return { ok, status, type, body, fromClone: true };
    },
  };
  return res;
}

test('sw install precaches all PWA and module assets and calls skipWaiting', async () => {
  const sw = await loadServiceWorker();
  let waitPromise = null;
  sw.listeners.get('install')({
    waitUntil(p) {
      waitPromise = p;
    },
  });
  await waitPromise;

  assertEqual(sw.wasSkipWaitingCalled(), true);
  const cacheNames = await sw.caches.keys();
  assertEqual(cacheNames.length, 1);
  const precached = [...sw.caches._store.get(cacheNames[0]).keys()];

  const required = [
    './',
    'index.html',
    'manifest.webmanifest',
    'assets/icon-180.png',
    'assets/icon-512.png',
    'src/styles.css',
    'src/constants.js',
    'src/state.js',
    'src/episodes.js',
    'src/api.js',
    'src/render.js',
    'src/app.js',
  ];
  for (const asset of required) {
    assert(precached.includes(asset), `missing precached asset: ${asset}`);
  }
});

test('sw activate deletes old caches and calls clients.claim', async () => {
  const sw = await loadServiceWorker({
    initialCaches: {
      'show-tracker-v1': { 'index.html': { body: 'old' } },
      'konki-v2': { 'index.html': { body: 'older' } },
      'konki-v3': { 'index.html': { body: 'current' } },
    },
  });

  let waitPromise = null;
  sw.listeners.get('activate')({
    waitUntil(p) {
      waitPromise = p;
    },
  });
  await waitPromise;

  assertEqual(sw.wasClaimCalled(), true);
  assertDeepEqual(await sw.caches.keys(), ['konki-v3']);
});

test('sw fetch ignores non-GET and cross-origin requests', async () => {
  let fetchCalled = false;
  const sw = await loadServiceWorker({
    fetchImpl: async () => {
      fetchCalled = true;
      return makeResponse();
    },
  });

  let responded = false;
  sw.listeners.get('fetch')({
    request: { method: 'POST', url: 'https://konki.app/api' },
    respondWith() {
      responded = true;
    },
  });
  assertEqual(responded, false, 'POST must be ignored');

  sw.listeners.get('fetch')({
    request: { method: 'GET', url: 'https://api.tvmaze.com/shows/1' },
    respondWith() {
      responded = true;
    },
  });
  assertEqual(responded, false, 'cross-origin GET must be ignored');
  assertEqual(fetchCalled, false);
});

test('sw fetch caches ok basic GET responses and skips errors/opaque responses', async () => {
  const responses = new Map([
    ['https://konki.app/styles.css', makeResponse({ ok: true, type: 'basic', body: 'css' })],
    ['https://konki.app/missing.js', makeResponse({ ok: false, status: 404, type: 'basic' })],
    ['https://konki.app/err.js', makeResponse({ ok: false, status: 500, type: 'basic' })],
    ['https://konki.app/opaque.png', makeResponse({ ok: true, type: 'opaque' })],
  ]);

  const sw = await loadServiceWorker({
    fetchImpl: async (req) => responses.get(req.url),
  });

  async function runFetch(url) {
    let promise = null;
    sw.listeners.get('fetch')({
      request: { method: 'GET', url, mode: 'same-origin' },
      respondWith(p) {
        promise = p;
      },
    });
    const res = await promise;
    await Promise.resolve();
    await Promise.resolve();
    return res;
  }

  const cssRes = await runFetch('https://konki.app/styles.css');
  assertEqual(cssRes.body, 'css');
  assert(
    await sw.caches.match('https://konki.app/styles.css'),
    'ok basic response should be cached'
  );

  await runFetch('https://konki.app/missing.js');
  await runFetch('https://konki.app/err.js');
  await runFetch('https://konki.app/opaque.png');

  assertEqual(await sw.caches.match('https://konki.app/missing.js'), undefined);
  assertEqual(await sw.caches.match('https://konki.app/err.js'), undefined);
  assertEqual(await sw.caches.match('https://konki.app/opaque.png'), undefined);
});

test('sw offline fetch uses cache (ignoreSearch) and index.html on navigate', async () => {
  const sw = await loadServiceWorker({
    initialCaches: {
      'konki-v2': {
        'https://konki.app/styles.css': { body: 'cached-css' },
        'index.html': { body: 'cached-index' },
      },
    },
    fetchImpl: async () => {
      throw new Error('Network offline');
    },
  });

  async function runOffline(request) {
    let promise = null;
    sw.listeners.get('fetch')({
      request,
      respondWith(p) {
        promise = p;
      },
    });
    return promise;
  }

  const withQuery = await runOffline({
    method: 'GET',
    url: 'https://konki.app/styles.css?v=123',
    mode: 'no-cors',
  });
  assertEqual(withQuery.body, 'cached-css', 'should match cache ignoring search params');

  const navFallback = await runOffline({
    method: 'GET',
    url: 'https://konki.app/unknown-route',
    mode: 'navigate',
  });
  assertEqual(navFallback.body, 'cached-index', 'navigate should fall back to index.html');

  const uncachedAsset = await runOffline({
    method: 'GET',
    url: 'https://konki.app/not-cached.js',
    mode: 'same-origin',
  });
  assertEqual(uncachedAsset, undefined);
});
