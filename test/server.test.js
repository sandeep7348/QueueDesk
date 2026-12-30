'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createQueueServer } = require('../server.js');

async function startTestServer(t, setupSecret = 'test-only-setup-secret') {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'queuedesk-test-'));
  const dataFile = path.join(directory, 'queues.json');
  const app = await createQueueServer({ dataFile, setupSecret });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return { baseUrl: `http://127.0.0.1:${app.server.address().port}`, dataFile };
}

async function jsonRequest(baseUrl, route, { method = 'GET', cookie, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.get('set-cookie') || '';
  return { response, data: await response.json().catch(() => ({})), cookie: setCookie.split(';')[0], setCookie };
}

test('owner setup, staff invitations, cookie sessions, roles, and revocation work across clients', async (t) => {
  const { baseUrl, dataFile } = await startTestServer(t);
  const setup = await jsonRequest(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'owner@example.test', password: 'owner-password-123', setupSecret: 'test-only-setup-secret' } });
  assert.equal(setup.response.status, 201);
  assert.match(setup.setCookie, /HttpOnly/);
  assert.match(setup.setCookie, /SameSite=Strict/);
  const ownerCookie = setup.cookie;
  const bootstrap = await jsonRequest(baseUrl, '/api/auth/bootstrap');
  assert.equal(bootstrap.data.ownerSetupAvailable, false);

  const invite = await jsonRequest(baseUrl, '/api/staff/invites', { method: 'POST', cookie: ownerCookie, body: { email: 'staff@example.test' } });
  assert.equal(invite.response.status, 201);
  const accepted = await jsonRequest(baseUrl, '/api/staff/invites/accept', { method: 'POST', body: { token: invite.data.token, email: 'staff@example.test', password: 'staff-password-123' } });
  assert.equal(accepted.response.status, 201);
  const staffCookie = accepted.cookie;
  const staffFeedback = await jsonRequest(baseUrl, '/api/staff/feedback', { method: 'POST', cookie: staffCookie, body: { rating: 'clear' } });
  assert.equal(staffFeedback.response.status, 200);

  const created = await jsonRequest(baseUrl, '/api/queues', { method: 'POST', cookie: staffCookie, body: { state: { open: false, served: 1, people: [{ id: 'queue-1', name: 'Sensitive name must not persist', type: 'Private visit type', status: 'serving', duration: 12, startedAt: Date.now() }] } } });
  assert.equal(created.response.status, 201);
  const { queueId, publicToken } = created.data;
  const customer = await jsonRequest(baseUrl, '/api/public', { headers: { Authorization: `Bearer ${publicToken}` } });
  assert.equal(customer.response.status, 200);
  assert.equal(customer.data.open, false);
  assert.doesNotMatch(JSON.stringify(customer.data), /Sensitive name|Private visit type/);
  assert.equal(customer.data.people[0].id, 'queue-1');
  const visitorWrite = await jsonRequest(baseUrl, `/api/queues/${queueId}`, { method: 'PUT', headers: { Authorization: `Bearer ${publicToken}` }, body: { state: { served: 99, people: [] } } });
  assert.equal(visitorWrite.response.status, 401);

  const changed = await jsonRequest(baseUrl, `/api/queues/${queueId}`, { method: 'PUT', cookie: staffCookie, body: { state: { open: true, served: 2, people: [{ id: 'queue-2', status: 'waiting', duration: 8, elapsedMs: 5000 }] } } });
  assert.equal(changed.response.status, 200);
  assert.equal((await jsonRequest(baseUrl, '/api/public', { headers: { Authorization: `Bearer ${publicToken}` } })).data.open, true);
  const publicFeedback = await jsonRequest(baseUrl, '/api/public/feedback', { method: 'POST', headers: { Authorization: `Bearer ${publicToken}` }, body: { rating: 'close' } });
  assert.equal(publicFeedback.response.status, 200);
  const manager = await jsonRequest(baseUrl, '/api/queues', { cookie: ownerCookie });
  assert.equal(manager.data.queues[0].state.feedback.close, 1);

  const staffListAsStaff = await jsonRequest(baseUrl, '/api/staff', { cookie: staffCookie });
  assert.equal(staffListAsStaff.response.status, 403);
  const rotatedAsStaff = await jsonRequest(baseUrl, `/api/queues/${queueId}/rotate-link`, { method: 'POST', cookie: staffCookie });
  assert.equal(rotatedAsStaff.response.status, 403);
  const rotated = await jsonRequest(baseUrl, `/api/queues/${queueId}/rotate-link`, { method: 'POST', cookie: ownerCookie });
  assert.equal(rotated.response.status, 200);
  assert.equal((await jsonRequest(baseUrl, '/api/public', { headers: { Authorization: `Bearer ${publicToken}` } })).response.status, 404);
  assert.equal((await jsonRequest(baseUrl, '/api/public', { headers: { Authorization: `Bearer ${rotated.data.publicToken}` } })).response.status, 200);

  const listedStaff = await jsonRequest(baseUrl, '/api/staff', { cookie: ownerCookie });
  assert.equal(listedStaff.data.staff[0].email, 'staff@example.test');
  assert.equal(listedStaff.data.staffFeedback.clear, 1);
  const revoked = await jsonRequest(baseUrl, `/api/staff/${listedStaff.data.staff[0].id}`, { method: 'DELETE', cookie: ownerCookie });
  assert.equal(revoked.response.status, 200);
  assert.equal((await jsonRequest(baseUrl, '/api/auth/session', { cookie: staffCookie })).response.status, 401);

  const persisted = await fs.readFile(dataFile, 'utf8');
  assert.doesNotMatch(persisted, /Sensitive name|Private visit type|owner-password-123|staff-password-123/);
  assert.doesNotMatch(persisted, new RegExp(invite.data.token));
  assert.doesNotMatch(persisted, new RegExp(publicToken));
  assert.match(persisted, /passwordHash/);
  assert.match(persisted, /salt/);
});

test('setup needs its secret, invalid inputs are rejected, and static serving is allowlisted', async (t) => {
  const first = await startTestServer(t, '');
  const disabled = await jsonRequest(first.baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'owner@example.test', password: 'long-password-123', setupSecret: '' } });
  assert.equal(disabled.response.status, 503);
  assert.equal((await jsonRequest(first.baseUrl, '/staff.html')).response.status, 200);
  assert.equal((await jsonRequest(first.baseUrl, '/staff.js')).response.status, 200);
  assert.equal((await jsonRequest(first.baseUrl, '/server.js')).response.status, 404);

  const second = await startTestServer(t);
  const badSetup = await jsonRequest(second.baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'bad', password: 'short', setupSecret: 'test-only-setup-secret' } });
  assert.equal(badSetup.response.status, 400);
  const noSession = await jsonRequest(second.baseUrl, '/api/queues', { method: 'POST', body: { state: { served: 0, people: [] } } });
  assert.equal(noSession.response.status, 401);
  const invalidLogin = await jsonRequest(second.baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'owner@example.test', password: 'owner-password-123', setupSecret: 'test-only-setup-secret' } });
  const invalidQueue = await jsonRequest(second.baseUrl, '/api/queues', { method: 'POST', cookie: invalidLogin.cookie, body: { state: { served: 0, people: [{ id: 'x', status: 'waiting', duration: 999 }] } } });
  assert.equal(invalidQueue.response.status, 400);
  const invalidOpen = await jsonRequest(second.baseUrl, '/api/queues', { method: 'POST', cookie: invalidLogin.cookie, body: { state: { open: 'false', served: 0, people: [] } } });
  assert.equal(invalidOpen.response.status, 400);
});
