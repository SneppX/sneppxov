const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

function createWorker(options = {}) {
  const listeners = new Map();
  const deleted = [];
  const opened = [];
  const cacheMatches = [];
  const cacheWrites = [];
  let globalCacheMatchCalls = 0;
  let networkCalls = 0;

  const cache = {
    addAll: async () => {},
    match: async request => {
      cacheMatches.push(request.url);
      return options.cachedResponse || null;
    },
    put: async (request, response) => {
      cacheWrites.push({ url: request.url, response });
    },
  };
  const caches = {
    keys: async () => options.cacheNames || [],
    delete: async name => {
      deleted.push(name);
      return true;
    },
    open: async name => {
      opened.push(name);
      return cache;
    },
    match: async () => {
      globalCacheMatchCalls += 1;
      return null;
    },
  };
  const self = {
    location: { origin: 'https://sneppx.github.io' },
    clients: { claim: async () => {} },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    skipWaiting() {},
  };
  const networkResponse = options.networkResponse || {
    ok: true,
    clone: () => ({ cached: true }),
  };

  vm.runInNewContext(source, {
    self,
    caches,
    URL,
    Promise,
    fetch: async () => {
      networkCalls += 1;
      return networkResponse;
    },
  });

  return {
    listeners,
    deleted,
    opened,
    cacheMatches,
    cacheWrites,
    get globalCacheMatchCalls() {
      return globalCacheMatchCalls;
    },
    get networkCalls() {
      return networkCalls;
    },
  };
}

test('activation only deletes caches owned by SneppXOV', async () => {
  const worker = createWorker({
    cacheNames: ['sneppxov-v10', 'another-project-v2', 'sneppxov-v9'],
  });
  let activation;

  worker.listeners.get('activate')({
    waitUntil(promise) {
      activation = promise;
    },
  });
  await activation;

  assert.deepEqual(worker.deleted.sort(), ['sneppxov-v10', 'sneppxov-v9']);
});

test('same-origin requests use only the SneppXOV cache', async () => {
  const response = {
    ok: true,
    clone: () => ({ cached: true }),
  };
  const worker = createWorker({ networkResponse: response });
  const request = {
    method: 'GET',
    url: 'https://sneppx.github.io/sneppxov/index.html',
  };
  let result;

  worker.listeners.get('fetch')({
    request,
    respondWith(promise) {
      result = promise;
    },
  });

  assert.equal(await result, response);
  assert.deepEqual(worker.opened, ['sneppxov-v11']);
  assert.deepEqual(worker.cacheMatches, [request.url]);
  assert.equal(worker.cacheWrites.length, 1);
  assert.equal(worker.globalCacheMatchCalls, 0);
});

test('cached responses avoid a network request', async () => {
  const cached = { cached: true };
  const worker = createWorker({ cachedResponse: cached });
  let result;

  worker.listeners.get('fetch')({
    request: {
      method: 'GET',
      url: 'https://sneppx.github.io/sneppxov/index.html',
    },
    respondWith(promise) {
      result = promise;
    },
  });

  assert.equal(await result, cached);
  assert.equal(worker.networkCalls, 0);
});

test('non-GET and cross-origin requests are not intercepted', () => {
  const worker = createWorker();
  let responded = false;

  worker.listeners.get('fetch')({
    request: {
      method: 'POST',
      url: 'https://sneppx.github.io/sneppxov/updates',
    },
    respondWith() {
      responded = true;
    },
  });
  assert.equal(responded, false);

  worker.listeners.get('fetch')({
    request: {
      method: 'GET',
      url: 'https://api.github.com/repos/SneppX/vstodo',
    },
    respondWith() {
      responded = true;
    },
  });
  assert.equal(responded, false);
});
