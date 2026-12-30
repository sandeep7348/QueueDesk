const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const customerScript = fs.readFileSync(path.join(__dirname, '..', 'customer.js'), 'utf8');
const NOW = new Date('2026-12-29T12:00:00Z').getTime();

function mountCustomerView(initialState, options = {}) {
  const selectors = [
    '#customer-list', '#customer-empty', '#customer-serving',
    '#customer-ahead', '#customer-wait', '#customer-updated', '#customer-status',
    '#customer-live-dot', '#customer-title', '#customer-note'
  ];
  const elements = Object.fromEntries(selectors.map((selector) => [selector, {
    textContent: '', innerHTML: '', hidden: false,
    replaceChildren() { this.innerHTML = ''; }
  }]));
  const listeners = {};
  let stored = initialState == null ? null : JSON.stringify(initialState);
  class FixedDate extends Date { static now() { return NOW; } }
  const context = {
    document: { querySelector: (selector) => elements[selector] },
    localStorage: { getItem: () => stored },
    window: { location: { hash: options.token ? `#${options.token}` : '' }, addEventListener: (name, handler) => { listeners[name] = handler; } },
    Date: FixedDate,
    setInterval() {},
    fetch: options.fetch,
    Math, Number, String, JSON
  };
  vm.runInNewContext(customerScript, context, { filename: 'customer.js' });
  return {
    elements,
    update(nextState) {
      stored = nextState == null ? null : JSON.stringify(nextState);
      listeners.storage({ key: 'queuedesk.v1' });
    }
  };
}

test('customer view explains when no front-desk queue is available', () => {
  const view = mountCustomerView(null);
  assert.equal(view.elements['#customer-serving'].textContent, 'Queue not available');
  assert.match(view.elements['#customer-updated'].textContent, /Open the front desk/);
  assert.equal(view.elements['#customer-list'].innerHTML, '');
});

test('customer link reads the shared API with its bearer token and displays no personal data', async () => {
  let requestOptions;
  const view = mountCustomerView(null, {
    token: 'test-public-token',
    fetch: async (_url, options) => {
      requestOptions = options;
      return {
        ok: true,
        json: async () => ({ served: 0, people: [
          { id: 'remote-1', status: 'waiting', duration: 7, name: 'Should never be sent' },
          { id: 'remote-2', status: 'waiting', duration: 4 }
        ] })
      };
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requestOptions.headers.Authorization, 'Bearer test-public-token');
  assert.match(view.elements['#customer-list'].innerHTML, /Queue 01/);
  assert.match(view.elements['#customer-list'].innerHTML, /Up next/);
  assert.match(view.elements['#customer-list'].innerHTML, /~7 min/);
  assert.doesNotMatch(view.elements['#customer-list'].innerHTML, /Should never be sent/);
});

test('customer view shows an empty shift clearly', () => {
  const view = mountCustomerView({ people: [], serviceMinutes: {} });
  assert.equal(view.elements['#customer-serving'].textContent, 'No one yet');
  assert.equal(view.elements['#customer-ahead'].textContent, '0');
  assert.equal(view.elements['#customer-wait'].textContent, 'No wait');
  assert.equal(view.elements['#customer-empty'].hidden, false);
  assert.equal(view.elements['#customer-list'].hidden, true);
});

test('customer view clearly says when new check-ins are closed and preserves the line', () => {
  const view = mountCustomerView({ open: false, people: [
    { id: 'waiting-1', status: 'waiting', arrivedAt: NOW, duration: 8 }
  ] });
  assert.equal(view.elements['#customer-status'].textContent, 'CHECK-INS CLOSED');
  assert.equal(view.elements['#customer-live-dot'].hidden, true);
  assert.equal(view.elements['#customer-title'].textContent, 'Check-ins are closed for now.');
  assert.match(view.elements['#customer-note'].textContent, /not taking new arrivals/);
  assert.match(view.elements['#customer-list'].innerHTML, /Queue 01/);
});

test('customer wait estimate includes completed active time before a pause', () => {
  const view = mountCustomerView({ people: [
    { id: 'serving-paused-once', status: 'serving', duration: 20, startedAt: NOW - 2 * 60000, elapsedMs: 10 * 60000 },
    { id: 'waiting-after', status: 'waiting', duration: 6 },
    { id: 'waiting-third', status: 'waiting', duration: 6 }
  ] });
  assert.equal(view.elements['#customer-wait'].textContent, '~8 min');
  assert.match(view.elements['#customer-list'].innerHTML, /~8 min/);
  assert.match(view.elements['#customer-list'].innerHTML, /~14 min/);
});

test('customer view orders anonymous tickets and includes active service in estimates', () => {
  const view = mountCustomerView({
    serviceMinutes: { Consultation: 20, 'Follow-up': 10, Pickup: 4 },
    people: [
      { id: 'serving', name: 'Private name', type: 'Consultation', status: 'serving', arrivedAt: NOW - 1800000, startedAt: NOW - 7 * 60000 },
      { id: 'first', name: 'Another private name', type: 'Follow-up', status: 'waiting', arrivedAt: NOW - 10000 },
      { id: 'second', name: 'Third private name', type: 'Pickup', status: 'waiting', arrivedAt: NOW - 5000 },
      { id: 'paused', name: 'Paused private name', type: 'Consultation', status: 'paused', arrivedAt: NOW - 20000 }
    ]
  });
  const html = view.elements['#customer-list'].innerHTML;
  assert.equal(view.elements['#customer-serving'].textContent, 'In service');
  assert.equal(view.elements['#customer-ahead'].textContent, '2');
  assert.match(html, /Now serving/);
  assert.match(html, /Queue 02/);
  assert.match(html, /Queue 03/);
  assert.match(html, /Serving now/);
  assert.match(html, /~13 min/);
  assert.match(html, /~23 min/);
  assert.doesNotMatch(html, /Private name|Another private name|Third private name|Paused private name/);
  assert.doesNotMatch(html, /Paused/);
});

test('customer view updates when another tab changes queue storage', () => {
  const view = mountCustomerView({ people: [], serviceMinutes: {} });
  view.update({
    people: [{ id: 'next', name: 'Sam', type: 'Pickup', status: 'waiting', arrivedAt: NOW }],
    serviceMinutes: { Pickup: 4 }
  });
  assert.equal(view.elements['#customer-ahead'].textContent, '1');
  assert.equal(view.elements['#customer-wait'].textContent, 'Up next');
  assert.match(view.elements['#customer-list'].innerHTML, /Queue 01/);
});
