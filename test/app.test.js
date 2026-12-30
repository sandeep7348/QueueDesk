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
      addEventListener() {}, setAttribute() {}, querySelector: () => element('#arrival-submit'), showModal() {}, close() {}, select() {}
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

test('wait report compares the arrival estimate with actual start time and skips untracked entries', () => {
  const { context, elements, storage } = loadApp();
  context.addPerson('', 'General visit');
  const addedQueue = JSON.parse(storage.get('queuedesk.v1'));
  assert.equal(addedQueue.people[0].waitPredictionTracked, true);
  assert.equal(addedQueue.people[0].predictedWaitMinutes, 0);

  const now = Date.now();
  context.recordWaitAccuracy({
    type: 'General visit', arrivedAt: now - 10 * 60000,
    predictedWaitMinutes: 6, waitPredictionTracked: true
  });
  context.render();
  const report = JSON.parse(storage.get('queuedesk.wait-metrics.v1'));
  assert.equal(report['General visit'][0].absoluteError, 4);
  assert.match(elements.get('#wait-accuracy-foot').textContent, /Average wait error: 4 min across 1 served visits/);
  const before = storage.get('queuedesk.wait-metrics.v1');
  context.recordWaitAccuracy({ type: 'General visit', arrivedAt: now, predictedWaitMinutes: 0, waitPredictionTracked: true, demo: true });
  context.recordWaitAccuracy({ type: 'General visit', arrivedAt: now, predictedWaitMinutes: 0, waitPredictionTracked: true, metricTypeKnown: false });
  assert.equal(storage.get('queuedesk.wait-metrics.v1'), before);
});

test('daily CSV summary exports only local counters and anonymous wait metrics', () => {
  const { context } = loadApp();
  context.addPerson('Private customer name', 'General visit');
  const now = Date.now();
  context.recordWaitAccuracy({ type: 'General visit', arrivedAt: now - 10 * 60000, predictedWaitMinutes: 6, waitPredictionTracked: true });
  context.recordLocalServedVisit();
  const lines = context.buildDailyReportCsv().split('\r\n');
  assert.equal(lines[0], '"date","scope","arrivals","visits_served","visit_type","wait_samples","average_actual_wait_minutes","average_absolute_estimate_error_minutes"');
  assert.match(lines[1], /"this browser","1","1","General visit","1","10","4"/);
  assert.doesNotMatch(lines.join('\n'), /Private customer name|name/i);
});

test('check-ins can close and reopen while the existing queue remains', () => {
  const { context, elements, storage } = loadApp();
  context.addPerson('', 'General visit');
  const beforeClose = JSON.parse(storage.get('queuedesk.v1'));
  assert.equal(beforeClose.people.length, 1);
  context.toggleCheckIns();
  assert.equal(elements.get('#checkin-toggle').textContent, 'Reopen check-ins');
  assert.equal(elements.get('#arrival-submit').disabled, true);
  context.addPerson('', 'Pickup');
  assert.equal(JSON.parse(storage.get('queuedesk.v1')).people.length, 1);
  context.toggleCheckIns();
  assert.equal(elements.get('#checkin-toggle').textContent, 'Close check-ins');
  assert.equal(elements.get('#arrival-submit').disabled, false);
  context.addPerson('', 'Pickup');
  assert.equal(JSON.parse(storage.get('queuedesk.v1')).people.length, 2);
});

test('staff refreshes queue changes made on another device', async () => {
  const { context, storage } = loadApp();
  storage.set('queuedesk.remote.v1', JSON.stringify({ queueId: 'queue-1', publicToken: 'token' }));
  let queueReads = 0;
  context.fetch = async (url) => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ user: { id: 'staff-1' } }) };
    queueReads += 1;
    return { ok: true, json: async () => ({ queues: [{ queueId: 'queue-1', state: queueReads === 1
      ? { open: true, served: 0, people: [] }
      : { open: false, served: 2, people: [{ id: 'remote-person', status: 'waiting', duration: 9, startedAt: null, elapsedMs: 0 }] } }] }) };
  };

  await context.restoreRemoteState();
  await context.syncRemoteQueue();
  const saved = JSON.parse(storage.get('queuedesk.v1'));
  assert.equal(saved.open, false);
  assert.equal(saved.served, 2);
  assert.equal(saved.people[0].id, 'remote-person');
});

test('staff refresh does not replace a local edit made while the request is in flight', async () => {
  const { context, storage } = loadApp();
  storage.set('queuedesk.remote.v1', JSON.stringify({ queueId: 'queue-1', publicToken: 'token' }));
  context.fetch = async (url) => url === '/api/auth/session'
    ? { ok: true, json: async () => ({ user: { id: 'staff-1' } }) }
    : { ok: true, json: async () => ({ queues: [{ queueId: 'queue-1', state: { open: true, served: 0, people: [] } }] }) };
  await context.restoreRemoteState();
  let finishRead;
  context.fetch = (url, options = {}) => {
    if (url === '/api/queues' && !options.method) return new Promise((resolve) => { finishRead = resolve; });
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };

  const refresh = context.syncRemoteQueue();
  context.addPerson('', 'General visit');
  finishRead({ ok: true, json: async () => ({ queues: [{ queueId: 'queue-1', state: { open: false, served: 0, people: [] } }] }) });
  await refresh;
  assert.equal(JSON.parse(storage.get('queuedesk.v1')).open, true);
  assert.equal(JSON.parse(storage.get('queuedesk.v1')).people[0].id, 'test-id');
});
