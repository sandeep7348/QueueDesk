'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appScript = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function loadApp() {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      value: selector === '#service-time-type' ? 'General visit' : '', textContent: '', innerHTML: '', hidden: false,
      disabled: false, dataset: {}, classList: { add() {}, remove() {} },
      addEventListener() {}, showModal() {}, close() {}, select() {}
    });
    return elements.get(selector);
  };
  const storage = new Map();
  const context = {
    document: { querySelector: element },
    localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    window: { location: { origin: 'http://localhost:3000', pathname: '/' }, confirm: () => true, prompt() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    crypto: { randomUUID: () => 'test-id' },
    fetch: async (url) => ({ ok: false, status: url === '/api/health' ? 404 : 401 }),
    setInterval() {}, setTimeout, clearTimeout, Date, JSON, Math, Number, String
  };
  vm.runInNewContext(appScript, context, { filename: 'app.js' });
  return { context, elements, storage };
}

test('service estimate learns from three real completions and skips demo or unknown-type visits', () => {
  const { context, elements, storage } = loadApp();
  const now = Date.now();
  context.recordCompletedDuration({ type: 'General visit', status: 'serving', startedAt: now - 10 * 60000 });
  context.recordCompletedDuration({ type: 'General visit', status: 'serving', startedAt: now - 20 * 60000 });
  assert.equal(elements.get('#service-minutes').value, 12, 'fewer than three samples keep the existing default estimate');
  context.recordCompletedDuration({ type: 'General visit', status: 'serving', startedAt: now - 30 * 60000 });
  context.render();
  assert.equal(elements.get('#service-minutes').value, 20);
  const before = storage.get('queuedesk.service-metrics.v1');
  context.recordCompletedDuration({ type: 'General visit', status: 'serving', startedAt: now - 15 * 60000, demo: true });
  context.recordCompletedDuration({ type: 'General visit', status: 'serving', startedAt: now - 15 * 60000, metricTypeKnown: false });
  assert.equal(storage.get('queuedesk.service-metrics.v1'), before);
});
