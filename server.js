'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_PEOPLE = 200;
const MAX_ACTIVE_QUEUES = 500;
const QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/customer.html', ['customer.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/customer.js', ['customer.js', 'text/javascript; charset=utf-8']]
]);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function tokenMatches(rawToken, digest) {
  if (typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(rawToken) || typeof digest !== 'string') return false;
  const candidate = Buffer.from(sha256(rawToken), 'hex');
  const expected = Buffer.from(digest, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function safePositiveInteger(value, max) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= max ? number : null;
}

function sanitizeState(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.people) || input.people.length > MAX_PEOPLE) {
    throw Object.assign(new Error('Queue state is invalid or too large.'), { statusCode: 400 });
  }
  const served = safePositiveInteger(input.served, 1_000_000);
  if (served === null) throw Object.assign(new Error('Served count is invalid.'), { statusCode: 400 });

  const ids = new Set();
  let servingCount = 0;
  const people = input.people.map((person) => {
    if (!person || typeof person.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(person.id) || ids.has(person.id)) {
      throw Object.assign(new Error('A queue entry has an invalid or duplicate ID.'), { statusCode: 400 });
    }
    ids.add(person.id);
    if (!['waiting', 'serving', 'paused'].includes(person.status)) {
      throw Object.assign(new Error('A queue entry has an invalid status.'), { statusCode: 400 });
    }
    if (person.status === 'serving') servingCount += 1;
    const duration = Number(person.duration);
    if (!Number.isInteger(duration) || duration < 1 || duration > 180) {
      throw Object.assign(new Error('A queue entry has an invalid service duration.'), { statusCode: 400 });
    }
    const startedAt = person.status === 'serving' ? safePositiveInteger(person.startedAt, Date.now() + 60_000) : null;
    if (person.status === 'serving' && startedAt === null) {
      throw Object.assign(new Error('The active service start time is invalid.'), { statusCode: 400 });
    }
    return { id: person.id, status: person.status, duration, startedAt };
  });
  if (servingCount > 1) throw Object.assign(new Error('Only one visit can be in service.'), { statusCode: 400 });
  return { served, people };
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Request body is too large.'), { statusCode: 413 });
    }
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 });
  }
}

function bearer(request) {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization || '');
  return match?.[1] || '';
}

function originIsSameSite(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

function publicState(record) {
  return { served: record.state.served, people: record.state.people };
}

async function createQueueServer(options = {}) {
  const dataFile = options.dataFile || process.env.QUEUEDESK_DATA_FILE || path.join(ROOT, 'data', 'queues.json');
  let records = [];
  const createAttempts = new Map();
  try {
    const parsed = JSON.parse(await fs.readFile(dataFile, 'utf8'));
    if (Array.isArray(parsed)) records = parsed;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let persistChain = Promise.resolve();
  function persist() {
    const snapshot = JSON.stringify(records);
    persistChain = persistChain.then(async () => {
      await fs.mkdir(path.dirname(dataFile), { recursive: true });
      const temporaryFile = `${dataFile}.${process.pid}.tmp`;
      await fs.writeFile(temporaryFile, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporaryFile, dataFile);
    });
    return persistChain;
  }

  function findActive(predicate) {
    const now = Date.now();
    const record = records.find((entry) => now - entry.updatedAt < QUEUE_TTL_MS && predicate(entry));
    return record || null;
  }

  function canCreateQueue(request) {
    const forwardedFor = request.headers['x-forwarded-for'];
    const client = typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : request.socket.remoteAddress;
    const now = Date.now();
    const recent = (createAttempts.get(client) || []).filter((time) => now - time < 60 * 60 * 1000);
    if (recent.length >= 10) return false;
    recent.push(now);
    createAttempts.set(client, recent);
    return true;
  }

  async function handler(request, response) {
    const pathname = new URL(request.url, 'http://queuedesk.local').pathname;
    try {
      if (request.method === 'GET' && pathname === '/api/health') {
        sendJson(response, 200, { ok: true });
        return;
      }

      if (request.method === 'POST' && pathname === '/api/queues') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin queue creation is not allowed.' });
        if (!canCreateQueue(request)) return sendJson(response, 429, { error: 'Too many queue setups from this address. Try again later.' });
        records = records.filter((entry) => Date.now() - entry.updatedAt < QUEUE_TTL_MS);
        if (records.length >= MAX_ACTIVE_QUEUES) return sendJson(response, 503, { error: 'Too many active shared queues.' });
        const body = await readJson(request);
        const state = sanitizeState(body.state);
        const adminToken = crypto.randomBytes(32).toString('base64url');
        const publicToken = crypto.randomBytes(32).toString('base64url');
        const now = Date.now();
        const record = {
          id: crypto.randomUUID(), adminHash: sha256(adminToken), publicHash: sha256(publicToken),
          createdAt: now, updatedAt: now, state
        };
        records.push(record);
        await persist();
        sendJson(response, 201, { queueId: record.id, adminToken, publicToken, state: publicState(record) });
        return;
      }

      if (request.method === 'GET' && pathname === '/api/public') {
        const token = bearer(request);
        const record = findActive((entry) => tokenMatches(token, entry.publicHash));
        if (!record) return sendJson(response, 404, { error: 'Shared queue not found or expired.' });
        return sendJson(response, 200, publicState(record));
      }

      const adminMatch = /^\/api\/queues\/([a-f0-9-]{36})$/.exec(pathname);
      if (adminMatch && ['GET', 'PUT'].includes(request.method)) {
        if (request.method === 'PUT' && !originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin queue updates are not allowed.' });
        const record = findActive((entry) => entry.id === adminMatch[1] && tokenMatches(bearer(request), entry.adminHash));
        if (!record) return sendJson(response, 404, { error: 'Queue not found or expired.' });
        if (request.method === 'GET') return sendJson(response, 200, publicState(record));
        const body = await readJson(request);
        record.state = sanitizeState(body.state);
        record.updatedAt = Date.now();
        await persist();
        return sendJson(response, 200, publicState(record));
      }

      if (request.method === 'GET' || request.method === 'HEAD') {
        const asset = STATIC_FILES.get(pathname);
        if (asset) {
          const [filename, contentType] = asset;
          const contents = await fs.readFile(path.join(ROOT, filename));
          response.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
            'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY'
          });
          response.end(request.method === 'HEAD' ? undefined : contents);
          return;
        }
      }

      sendJson(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (error.code === 'ENOENT') return sendJson(response, 404, { error: 'Not found.' });
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (statusCode >= 500) process.stderr.write(`QueueDesk request failed: ${error.message}\n`);
      sendJson(response, statusCode, { error: statusCode >= 500 ? 'Request could not be completed.' : error.message });
    }
  }

  const server = http.createServer(handler);
  return { server, close: async () => { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); await persistChain; } };
}

if (require.main === module) {
  createQueueServer().then(({ server }) => {
    const port = Number(process.env.PORT) || 3000;
    server.listen(port, '0.0.0.0', () => process.stdout.write(`QueueDesk listening on port ${port}\n`));
  }).catch((error) => {
    process.stderr.write(`QueueDesk failed to start: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { createQueueServer, sanitizeState };
