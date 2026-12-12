const tests = [];

function writeLine(text) {
  if (typeof process !== 'undefined' && typeof console !== 'undefined') {
    console.log(text);
  } else if (typeof print === 'function') {
    print(text);
  }
}

function exitWithFailure(failedCount) {
  if (typeof process !== 'undefined' && typeof process.exit === 'function') {
    process.exit(1);
  }
  throw new Error(`${failedCount} test(s) failed`);
}

if (typeof globalThis.console === 'undefined') {
  globalThis.console = {
    log: (...args) => writeLine(args.map(String).join(' ')),
    warn: (...args) => writeLine(args.map(String).join(' ')),
    error: (...args) => writeLine(args.map(String).join(' ')),
  };
}

if (typeof globalThis.clearTimeout === 'undefined') {
  const nativeSetTimeout = globalThis.setTimeout;
  const activeTimers = new Set();
  let nextTimerId = 1;

  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    const id = nextTimerId;
    nextTimerId += 1;
    activeTimers.add(id);
    if (typeof nativeSetTimeout === 'function') {
      nativeSetTimeout(() => {
        if (!activeTimers.has(id)) {
          return;
        }
        activeTimers.delete(id);
        fn(...args);
      }, delay);
    }
    return id;
  };

  globalThis.clearTimeout = (id) => {
    activeTimers.delete(id);
  };
}

if (typeof globalThis.URL === 'undefined') {
  const FULL_URL_RE =
    /^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/;

  class PolyfillURL {
    constructor(input, base) {
      let raw = String(input);
      let match = FULL_URL_RE.exec(raw);
      if (!match && base !== undefined) {
        const baseUrl = base instanceof PolyfillURL ? base : new PolyfillURL(base);
        if (raw.startsWith('/')) {
          raw = `${baseUrl.origin}${raw}`;
        } else {
          const dir = baseUrl.pathname.replace(/[^/]*$/, '');
          raw = `${baseUrl.origin}${dir}${raw}`;
        }
        match = FULL_URL_RE.exec(raw);
      }
      if (!match) {
        throw new TypeError(`Invalid URL: ${input}`);
      }
      this.protocol = match[1].toLowerCase();
      this.host = match[2];
      const hostParts = this.host.split(':');
      this.hostname = hostParts[0];
      this.port = hostParts[1] || '';
      this.origin = `${this.protocol}//${this.host}`;
      this.pathname = match[3] || '/';
      this.search = match[4] || '';
      this.hash = match[5] || '';
      this.href = `${this.origin}${this.pathname}${this.search}${this.hash}`;
    }

    toString() {
      return this.href;
    }

    static createObjectURL() {
      return `blob:mock-${Math.random().toString(36).slice(2)}`;
    }

    static revokeObjectURL() {}
  }

  globalThis.URL = PolyfillURL;
}

if (typeof globalThis.AbortController === 'undefined') {
  class PolyfillAbortSignal {
    constructor() {
      this.aborted = false;
      this.reason = undefined;
      this._listeners = new Set();
    }

    addEventListener(type, fn) {
      if (type === 'abort' && typeof fn === 'function') {
        this._listeners.add(fn);
      }
    }

    removeEventListener(type, fn) {
      if (type === 'abort') {
        this._listeners.delete(fn);
      }
    }
  }

  class PolyfillAbortController {
    constructor() {
      this.signal = new PolyfillAbortSignal();
    }

    abort(reason) {
      if (this.signal.aborted) {
        return;
      }
      this.signal.aborted = true;
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      this.signal.reason = reason !== undefined ? reason : err;
      for (const listener of [...this.signal._listeners]) {
        listener({ type: 'abort', target: this.signal });
      }
    }
  }

  globalThis.AbortSignal = PolyfillAbortSignal;
  globalThis.AbortController = PolyfillAbortController;
}

if (typeof globalThis.File === 'undefined') {
  class PolyfillFile {
    constructor(parts = [], name = '', options = {}) {
      this._content = parts.map((part) => String(part)).join('');
      this.name = String(name);
      this.type = options.type || '';
      this.size = this._content.length;
    }

    async text() {
      return this._content;
    }
  }

  globalThis.File = PolyfillFile;
}

export async function readTextFile(relPath) {
  if (typeof globalThis.readFile === 'function') {
    return globalThis.readFile(relPath);
  }
  const fs = await import('node:fs');
  return fs.readFileSync(relPath, 'utf8');
}

export function test(name, fn) {
  tests.push({ name, fn });
}

function formatVal(val) {
  if (typeof val === 'string') {
    return JSON.stringify(val);
  }
  if (val === undefined) {
    return 'undefined';
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function assert(condition, message = 'Assertion failed') {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertEqual(actual, expected, message) {
  if (Object.is(actual, expected) || actual === expected) {
    return;
  }
  const detail = `Expected ${formatVal(expected)}, got ${formatVal(actual)}`;
  throw new Error(message ? `${message}: ${detail}` : detail);
}

function isDeepEqual(a, b) {
  if (Object.is(a, b) || a === b) {
    return true;
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) {
      return false;
    }
    return a.every((item, idx) => isDeepEqual(item, b[idx]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every(
    (key) => Object.prototype.hasOwnProperty.call(b, key) && isDeepEqual(a[key], b[key])
  );
}

export function assertDeepEqual(actual, expected, message) {
  if (isDeepEqual(actual, expected)) {
    return;
  }
  const detail = `Expected ${formatVal(expected)}, got ${formatVal(actual)}`;
  throw new Error(message ? `${message}: ${detail}` : detail);
}

function matchesError(error, match) {
  if (!match) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (match instanceof RegExp) {
    return match.test(msg);
  }
  if (typeof match === 'string') {
    return msg.includes(match);
  }
  if (typeof match === 'function') {
    return error instanceof match;
  }
  return true;
}

export function assertThrows(fn, match, message) {
  let threw = false;
  let caught;
  try {
    fn();
  } catch (error) {
    threw = true;
    caught = error;
  }
  if (!threw) {
    throw new Error(message || 'Expected function to throw');
  }
  if (!matchesError(caught, match)) {
    const detail = `Unexpected error: ${caught?.message || caught}`;
    throw new Error(message ? `${message}: ${detail}` : detail);
  }
  return caught;
}

export async function assertRejects(fnOrPromise, match, message) {
  let rejected = false;
  let caught;
  try {
    await (typeof fnOrPromise === 'function' ? fnOrPromise() : fnOrPromise);
  } catch (error) {
    rejected = true;
    caught = error;
  }
  if (!rejected) {
    throw new Error(message || 'Expected promise to reject');
  }
  if (!matchesError(caught, match)) {
    const detail = `Unexpected rejection: ${caught?.message || caught}`;
    throw new Error(message ? `${message}: ${detail}` : detail);
  }
  return caught;
}

export async function runTests() {
  let passed = 0;
  let failed = 0;
  for (const item of tests) {
    try {
      await item.fn();
      passed += 1;
    } catch (error) {
      failed += 1;
      writeLine(`FAIL ${item.name}`);
      writeLine(`  ${error?.message || error}`);
      if (error?.stack) {
        const firstFrame = String(error.stack).split('\n')[0];
        writeLine(`  ${firstFrame}`);
      }
    }
  }
  writeLine(`Tests: ${passed} passed, ${failed} failed, ${tests.length} total`);
  if (failed > 0) {
    exitWithFailure(failed);
  }
  return { passed, failed, total: tests.length };
}
