const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const customerScript = fs.readFileSync(path.join(__dirname, '..', 'customer.js'), 'utf8');
const NOW = new Date('2026-12-29T12:00:00Z').getTime();

function mountCustomerView(initialState) {
  const selectors = [
    '#customer-list', '#customer-empty', '#customer-serving',
    '#customer-ahead', '#customer-wait', '#customer-updated'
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
    window: { addEventListener: (name, handler) => { listeners[name] = handler; } },
    Date: FixedDate,
    setInterval() {},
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

test('customer view shows an empty shift clearly', () => {
  const view = mountCustomerView({ people: [], serviceMinutes: {} });
  assert.equal(view.elements['#customer-serving'].textContent, 'No one yet');
  assert.equal(view.elements['#customer-ahead'].textContent, '0');
  assert.equal(view.elements['#customer-wait'].textContent, 'No wait');
  assert.equal(view.elements['#customer-empty'].hidden, false);
  assert.equal(view.elements['#customer-list'].hidden, true);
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
