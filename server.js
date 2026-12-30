'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const ROOT = __dirname;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_PEOPLE = 200;
const MAX_ACTIVE_QUEUES = 500;
const QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/customer.html', ['customer.html', 'text/html; charset=utf-8']],
  ['/staff.html', ['staff.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/customer.js', ['customer.js', 'text/javascript; charset=utf-8']],
  ['/staff.js', ['staff.js', 'text/javascript; charset=utf-8']]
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

function stringsMatch(first, second) {
  const candidate = Buffer.from(sha256(String(first || '')), 'hex');
  const expected = Buffer.from(sha256(String(second || '')), 'hex');
  return crypto.timingSafeEqual(candidate, expected);
}

function safePositiveInteger(value, max) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= max ? number : null;
}

function validateEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function validatePassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 128;
}

function sanitizeState(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.people) || input.people.length > MAX_PEOPLE) {
    throw Object.assign(new Error('Queue state is invalid or too large.'), { statusCode: 400 });
  }
  const served = safePositiveInteger(input.served, 1_000_000);
  if (served === null) throw Object.assign(new Error('Served count is invalid.'), { statusCode: 400 });
  const open = input.open === undefined ? true : input.open;
  if (typeof open !== 'boolean') throw Object.assign(new Error('Check-in status is invalid.'), { statusCode: 400 });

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
    const elapsedMs = safePositiveInteger(person.elapsedMs ?? 0, 7 * 24 * 60 * 60 * 1000);
    if (elapsedMs === null) throw Object.assign(new Error('Accumulated service time is invalid.'), { statusCode: 400 });
    return { id: person.id, status: person.status, duration, startedAt, elapsedMs };
  });
  if (servingCount > 1) throw Object.assign(new Error('Only one visit can be in service.'), { statusCode: 400 });
  return { open, served, people };
}

function sendJson(response, statusCode, value, headers = {}) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers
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

function cookieValue(request, name) {
  const cookies = request.headers.cookie || '';
  const match = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!match) return '';
  try { return decodeURIComponent(match.slice(name.length + 1)); } catch { return ''; }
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
  return { open: record.state.open !== false, served: record.state.served, people: record.state.people };
}

function managerState(record) {
  return { ...publicState(record), feedback: record.feedback || { close: 0, off: 0 } };
}

function publicUser(user) {
  return { id: user.id, email: user.email, role: user.role };
}

async function createQueueServer(options = {}) {
  const dataFile = options.dataFile || process.env.QUEUEDESK_DATA_FILE || path.join(ROOT, 'data', 'queues.json');
  const setupSecret = options.setupSecret ?? process.env.QUEUEDESK_SETUP_SECRET ?? '';
  let database = { queues: [], users: [], invites: [], sessions: [], staffFeedback: { clear: 0, slow: 0, missing: 0 } };
  const limits = { queueCreates: new Map(), loginAttempts: new Map() };
  const feedbackAttempts = new Map();
  const staffFeedbackAttempts = new Map();
  let ownerSetupPending = false;
  try {
    const parsed = JSON.parse(await fs.readFile(dataFile, 'utf8'));
    if (Array.isArray(parsed)) database.queues = parsed;
    else if (parsed && typeof parsed === 'object') {
      database = {
        queues: Array.isArray(parsed.queues) ? parsed.queues : [],
        users: Array.isArray(parsed.users) ? parsed.users : [],
        invites: Array.isArray(parsed.invites) ? parsed.invites : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        staffFeedback: parsed.staffFeedback && typeof parsed.staffFeedback === 'object' ? {
          clear: safePositiveInteger(parsed.staffFeedback.clear, 1_000_000_000) || 0,
          slow: safePositiveInteger(parsed.staffFeedback.slow, 1_000_000_000) || 0,
          missing: safePositiveInteger(parsed.staffFeedback.missing, 1_000_000_000) || 0
        } : { clear: 0, slow: 0, missing: 0 }
      };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let persistChain = Promise.resolve();
  function persist() {
    const snapshot = JSON.stringify(database);
    persistChain = persistChain.then(async () => {
      await fs.mkdir(path.dirname(dataFile), { recursive: true });
      const temporaryFile = `${dataFile}.${process.pid}.tmp`;
      await fs.writeFile(temporaryFile, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporaryFile, dataFile);
    });
    return persistChain;
  }

  function clientKey(request) {
    const forwardedFor = request.headers['x-forwarded-for'];
    return typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : request.socket.remoteAddress;
  }

  function rateAllowed(map, key, limit, interval) {
    const now = Date.now();
    const recent = (map.get(key) || []).filter((time) => now - time < interval);
    if (recent.length >= limit) return false;
    recent.push(now);
    map.set(key, recent);
    return true;
  }

  function sessionFor(request) {
    const token = cookieValue(request, 'queuedesk_session');
    if (!tokenMatches(token, sha256(token))) return null;
    const session = database.sessions.find((entry) => tokenMatches(token, entry.tokenHash) && entry.expiresAt > Date.now());
    return session ? database.users.find((user) => user.id === session.userId && user.active) || null : null;
  }

  function sessionCookie(request, token, maxAge) {
    const secure = process.env.NODE_ENV === 'production' || request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `queuedesk_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
  }

  async function createSession(user, request, response) {
    const token = crypto.randomBytes(32).toString('base64url');
    database.sessions = database.sessions.filter((entry) => entry.expiresAt > Date.now());
    database.sessions.push({ userId: user.id, tokenHash: sha256(token), expiresAt: Date.now() + SESSION_TTL_MS });
    await persist();
    response.setHeader('Set-Cookie', sessionCookie(request, token, Math.floor(SESSION_TTL_MS / 1000)));
    return publicUser(user);
  }

  function ownedQueue(user, id) {
    return database.queues.find((queue) => queue.id === id && queue.workspaceId === user.workspaceId && Date.now() - queue.updatedAt < QUEUE_TTL_MS) || null;
  }

  async function handler(request, response) {
    const pathname = new URL(request.url, 'http://queuedesk.local').pathname;
    try {
      if (request.method === 'GET' && pathname === '/api/health') return sendJson(response, 200, { ok: true });

      if (request.method === 'POST' && pathname === '/api/auth/setup') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin account setup is not allowed.' });
        if (!setupSecret) return sendJson(response, 503, { error: 'Set QUEUEDESK_SETUP_SECRET before creating the owner account.' });
        if (database.users.length || ownerSetupPending) return sendJson(response, 409, { error: 'Owner account setup has already been completed.' });
        if (!rateAllowed(limits.loginAttempts, clientKey(request), 5, 15 * 60 * 1000)) return sendJson(response, 429, { error: 'Too many account attempts. Try again later.' });
        ownerSetupPending = true;
        try {
          const body = await readJson(request);
          const email = validateEmail(body.email);
          if (!stringsMatch(body.setupSecret, setupSecret)) return sendJson(response, 401, { error: 'Setup code is incorrect.' });
          if (!email || !validatePassword(body.password)) return sendJson(response, 400, { error: 'Enter a valid email and a password with at least 12 characters.' });
          const salt = crypto.randomBytes(16).toString('base64url');
          const passwordHash = (await scrypt(body.password, salt, 64)).toString('base64url');
          const user = { id: crypto.randomUUID(), workspaceId: crypto.randomUUID(), email, role: 'owner', active: true, salt, passwordHash, createdAt: Date.now() };
          database.users.push(user);
          const safeUser = await createSession(user, request, response);
          return sendJson(response, 201, { user: safeUser });
        } finally {
          ownerSetupPending = false;
        }
      }

      if (request.method === 'POST' && pathname === '/api/auth/login') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin sign-in is not allowed.' });
        const key = clientKey(request);
        if (!rateAllowed(limits.loginAttempts, key, 10, 15 * 60 * 1000)) return sendJson(response, 429, { error: 'Too many sign-in attempts. Try again later.' });
        const body = await readJson(request);
        const email = validateEmail(body.email);
        const user = database.users.find((entry) => entry.email === email && entry.active);
        const salt = user?.salt || 'queuedesk-no-account-salt';
        const candidate = (await scrypt(typeof body.password === 'string' ? body.password : '', salt, 64)).toString('base64url');
        if (!user || !stringsMatch(candidate, user.passwordHash)) return sendJson(response, 401, { error: 'Email or password is incorrect.' });
        const safeUser = await createSession(user, request, response);
        return sendJson(response, 200, { user: safeUser });
      }

      if (request.method === 'GET' && pathname === '/api/auth/session') {
        const user = sessionFor(request);
        return user ? sendJson(response, 200, { user: publicUser(user) }) : sendJson(response, 401, { error: 'Sign in required.' });
      }

      if (request.method === 'GET' && pathname === '/api/auth/bootstrap') {
        return sendJson(response, 200, {
          ownerSetupAvailable: Boolean(setupSecret) && database.users.length === 0,
          setupSecretConfigured: Boolean(setupSecret),
          ownerExists: database.users.length > 0
        });
      }

      if (request.method === 'POST' && pathname === '/api/auth/logout') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin sign-out is not allowed.' });
        const token = cookieValue(request, 'queuedesk_session');
        database.sessions = database.sessions.filter((entry) => !tokenMatches(token, entry.tokenHash));
        await persist();
        return sendJson(response, 200, { ok: true }, { 'Set-Cookie': sessionCookie(request, '', 0) });
      }

      if (request.method === 'POST' && pathname === '/api/staff/invites/accept') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin invitation acceptance is not allowed.' });
        const body = await readJson(request);
        const email = validateEmail(body.email);
        const invite = database.invites.find((entry) => tokenMatches(body.token, entry.tokenHash) && entry.expiresAt > Date.now());
        if (!invite) return sendJson(response, 404, { error: 'Invitation is invalid, expired, or already used.' });
        if (email !== invite.email) return sendJson(response, 400, { error: 'Use the email address this invitation was created for.' });
        if (!validatePassword(body.password)) return sendJson(response, 400, { error: 'Choose a password with at least 12 characters.' });
        if (database.users.some((entry) => entry.email === email && entry.active)) return sendJson(response, 409, { error: 'An active account already uses this email.' });
        const salt = crypto.randomBytes(16).toString('base64url');
        const passwordHash = (await scrypt(body.password, salt, 64)).toString('base64url');
        const user = { id: crypto.randomUUID(), workspaceId: invite.workspaceId, email, role: 'staff', active: true, salt, passwordHash, createdAt: Date.now() };
        database.users.push(user);
        database.invites = database.invites.filter((entry) => entry.id !== invite.id);
        const safeUser = await createSession(user, request, response);
        return sendJson(response, 201, { user: safeUser });
      }

      if (pathname.startsWith('/api/staff')) {
        const user = sessionFor(request);
        if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
        if (request.method === 'POST' && pathname === '/api/staff/feedback') {
          if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin staff feedback is not allowed.' });
          if (!rateAllowed(staffFeedbackAttempts, user.id, 5, 60 * 60 * 1000)) return sendJson(response, 429, { error: 'Staff feedback limit reached. Try again later.' });
          const body = await readJson(request);
          if (!['clear', 'slow', 'missing'].includes(body.rating)) return sendJson(response, 400, { error: 'Choose one of the available staff feedback options.' });
          database.staffFeedback = database.staffFeedback || { clear: 0, slow: 0, missing: 0 };
          database.staffFeedback[body.rating] = Math.min(1_000_000_000, database.staffFeedback[body.rating] + 1);
          await persist();
          return sendJson(response, 200, { ok: true });
        }
        if (user.role !== 'owner') return sendJson(response, 403, { error: 'Owner access is required.' });
        if (request.method === 'GET' && pathname === '/api/staff') {
          const staff = database.users.filter((entry) => entry.workspaceId === user.workspaceId && entry.id !== user.id && entry.active).map(publicUser);
          const invites = database.invites.filter((entry) => entry.workspaceId === user.workspaceId && entry.expiresAt > Date.now())
            .map(({ id, email, createdAt, expiresAt }) => ({ id, email, createdAt, expiresAt }));
          return sendJson(response, 200, { staff, invites, staffFeedback: database.staffFeedback || { clear: 0, slow: 0, missing: 0 } });
        }
        if (request.method === 'POST' && pathname === '/api/staff/invites') {
          if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin staff invitations are not allowed.' });
          const body = await readJson(request);
          const email = validateEmail(body.email);
          if (!email) return sendJson(response, 400, { error: 'Enter a valid staff email.' });
          if (database.users.some((entry) => entry.email === email && entry.active)) return sendJson(response, 409, { error: 'An active account already uses this email.' });
          const token = crypto.randomBytes(32).toString('base64url');
          const invite = { id: crypto.randomUUID(), workspaceId: user.workspaceId, email, role: 'staff', tokenHash: sha256(token), createdAt: Date.now(), expiresAt: Date.now() + INVITE_TTL_MS };
          database.invites.push(invite);
          await persist();
          return sendJson(response, 201, { id: invite.id, email, token, expiresAt: invite.expiresAt });
        }
        const revokeInvite = /^\/api\/staff\/invites\/([a-f0-9-]{36})$/.exec(pathname);
        if (request.method === 'DELETE' && revokeInvite) {
          if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin invite revocation is not allowed.' });
          const before = database.invites.length;
          database.invites = database.invites.filter((entry) => !(entry.id === revokeInvite[1] && entry.workspaceId === user.workspaceId));
          if (database.invites.length === before) return sendJson(response, 404, { error: 'Invitation not found.' });
          await persist();
          return sendJson(response, 200, { ok: true });
        }
        const revokeStaff = /^\/api\/staff\/([a-f0-9-]{36})$/.exec(pathname);
        if (request.method === 'DELETE' && revokeStaff) {
          if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin staff revocation is not allowed.' });
          const member = database.users.find((entry) => entry.id === revokeStaff[1] && entry.workspaceId === user.workspaceId && entry.role === 'staff' && entry.active);
          if (!member) return sendJson(response, 404, { error: 'Staff member not found.' });
          member.active = false;
          database.sessions = database.sessions.filter((entry) => entry.userId !== member.id);
          await persist();
          return sendJson(response, 200, { ok: true });
        }
        return sendJson(response, 404, { error: 'Not found.' });
      }

      if (request.method === 'GET' && pathname === '/api/public') {
        const token = request.headers.authorization?.replace(/^Bearer /, '') || '';
        const record = database.queues.find((entry) => Date.now() - entry.updatedAt < QUEUE_TTL_MS && tokenMatches(token, entry.publicHash));
        if (!record) return sendJson(response, 404, { error: 'Shared queue not found or expired.' });
        return sendJson(response, 200, publicState(record));
      }

      if (request.method === 'POST' && pathname === '/api/public/feedback') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin feedback is not allowed.' });
        const token = request.headers.authorization?.replace(/^Bearer /, '') || '';
        const record = database.queues.find((entry) => Date.now() - entry.updatedAt < QUEUE_TTL_MS && tokenMatches(token, entry.publicHash));
        if (!record) return sendJson(response, 404, { error: 'Shared queue not found or expired.' });
        if (!rateAllowed(feedbackAttempts, `${record.id}:${clientKey(request)}`, 20, 60 * 1000)) {
          return sendJson(response, 429, { error: 'Feedback limit reached. Try again later.' });
        }
        const body = await readJson(request);
        if (!['close', 'off'].includes(body.rating)) return sendJson(response, 400, { error: 'Choose one of the available estimate ratings.' });
        record.feedback = record.feedback || { close: 0, off: 0 };
        record.feedback[body.rating] = Math.min(1_000_000_000, (Number(record.feedback[body.rating]) || 0) + 1);
        await persist();
        return sendJson(response, 200, { ok: true });
      }

      const queueMatch = /^\/api\/queues\/([a-f0-9-]{36})(?:\/(rotate-link))?$/.exec(pathname);
      if (request.method === 'GET' && pathname === '/api/queues') {
        const user = sessionFor(request);
        if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
        const queues = database.queues.filter((entry) => entry.workspaceId === user.workspaceId && Date.now() - entry.updatedAt < QUEUE_TTL_MS)
          .sort((a, b) => b.updatedAt - a.updatedAt).map((entry) => ({ queueId: entry.id, state: managerState(entry), updatedAt: entry.updatedAt }));
        return sendJson(response, 200, { queues, user: publicUser(user) });
      }

      if (request.method === 'POST' && pathname === '/api/queues') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin queue creation is not allowed.' });
        const user = sessionFor(request);
        if (!user) return sendJson(response, 401, { error: 'Sign in to enable shared queues.' });
        if (!rateAllowed(limits.queueCreates, user.id, 10, 60 * 60 * 1000)) return sendJson(response, 429, { error: 'Too many queue setups. Try again later.' });
        database.queues = database.queues.filter((entry) => Date.now() - entry.updatedAt < QUEUE_TTL_MS);
        if (database.queues.length >= MAX_ACTIVE_QUEUES) return sendJson(response, 503, { error: 'Too many active shared queues.' });
        const body = await readJson(request);
        const state = sanitizeState(body.state);
        const publicToken = crypto.randomBytes(32).toString('base64url');
        const record = { id: crypto.randomUUID(), workspaceId: user.workspaceId, createdBy: user.id, publicHash: sha256(publicToken), createdAt: Date.now(), updatedAt: Date.now(), state, feedback: { close: 0, off: 0 } };
        database.queues.push(record);
        await persist();
        return sendJson(response, 201, { queueId: record.id, publicToken, state: publicState(record) });
      }

      if (queueMatch && request.method === 'POST' && queueMatch[2] === 'rotate-link') {
        if (!originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin link changes are not allowed.' });
        const user = sessionFor(request);
        if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
        if (user.role !== 'owner') return sendJson(response, 403, { error: 'Owner access is required to replace the customer link.' });
        const record = ownedQueue(user, queueMatch[1]);
        if (!record) return sendJson(response, 404, { error: 'Queue not found or expired.' });
        const publicToken = crypto.randomBytes(32).toString('base64url');
        record.publicHash = sha256(publicToken);
        record.updatedAt = Date.now();
        await persist();
        return sendJson(response, 200, { publicToken });
      }

      if (queueMatch && ['GET', 'PUT'].includes(request.method) && !queueMatch[2]) {
        const user = sessionFor(request);
        if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
        if (request.method === 'PUT' && !originIsSameSite(request)) return sendJson(response, 403, { error: 'Cross-origin queue updates are not allowed.' });
        const record = ownedQueue(user, queueMatch[1]);
        if (!record) return sendJson(response, 404, { error: 'Queue not found or expired.' });
        if (request.method === 'GET') return sendJson(response, 200, managerState(record));
        const body = await readJson(request);
        record.state = sanitizeState(body.state);
        record.updatedAt = Date.now();
        await persist();
        return sendJson(response, 200, managerState(record));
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
      return sendJson(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (error.code === 'ENOENT') return sendJson(response, 404, { error: 'Not found.' });
      const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (statusCode >= 500) process.stderr.write(`QueueDesk request failed: ${error.message}\n`);
      return sendJson(response, statusCode, { error: statusCode >= 500 ? 'Request could not be completed.' : error.message });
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
