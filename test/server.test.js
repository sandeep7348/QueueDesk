const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createQueueServer } = require('../server.js');

test('two separate clients read live anonymous state while admin writes stay private', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'queuedesk-test-'));
  const dataFile = path.join(directory, 'queues.json');
  const app = await createQueueServer({ dataFile });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  const initial = await fetch(`${baseUrl}/api/queues`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: { served: 1, people: [
      { id: 'queue-1', name: 'Sensitive name must not persist', type: 'Private visit type', status: 'serving', duration: 12, startedAt: Date.now() }
    ] } })
  });
  assert.equal(initial.status, 201);
  const { queueId, adminToken, publicToken } = await initial.json();
  const managerHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };
  const visitorHeaders = { Authorization: `Bearer ${publicToken}` };

  const visitorA = await fetch(`${baseUrl}/api/public`, { headers: visitorHeaders });
  assert.deepEqual(await visitorA.json(), { served: 1, people: [
    { id: 'queue-1', status: 'serving', duration: 12, startedAt: (await (await fetch(`${baseUrl}/api/public`, { headers: visitorHeaders })).json()).people[0].startedAt }
  ] });

  const unauthorized = await fetch(`${baseUrl}/api/queues/${queueId}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${publicToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: { served: 99, people: [] } })
  });
  assert.equal(unauthorized.status, 404);

  const updated = await fetch(`${baseUrl}/api/queues/${queueId}`, {
    method: 'PUT', headers: managerHeaders,
    body: JSON.stringify({ state: { served: 2, people: [
      { id: 'queue-2', status: 'waiting', duration: 8, name: 'Another private name' },
      { id: 'queue-3', status: 'waiting', duration: 5 }
    ] } })
  });
  assert.equal(updated.status, 200);

  const visitorB = await fetch(`${baseUrl}/api/public`, { headers: visitorHeaders });
  const shared = await visitorB.json();
  assert.equal(shared.served, 2);
  assert.deepEqual(shared.people.map((person) => [person.id, person.status, person.duration]), [
    ['queue-2', 'waiting', 8], ['queue-3', 'waiting', 5]
  ]);
  assert.doesNotMatch(JSON.stringify(shared), /Sensitive name|Private visit type|Another private name/);

  const persisted = await fs.readFile(dataFile, 'utf8');
  assert.doesNotMatch(persisted, /Sensitive name|Private visit type|Another private name/);
  assert.doesNotMatch(persisted, new RegExp(adminToken));
  assert.doesNotMatch(persisted, new RegExp(publicToken));
});

test('server rejects invalid queue state and serves only known static files', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'queuedesk-test-'));
  const app = await createQueueServer({ dataFile: path.join(directory, 'queues.json') });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  const invalid = await fetch(`${baseUrl}/api/queues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: { served: 0, people: [{ id: 'x', status: 'waiting', duration: 999 }] } })
  });
  assert.equal(invalid.status, 400);
  assert.equal((await fetch(`${baseUrl}/customer.html`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/server.js`)).status, 404);
});
