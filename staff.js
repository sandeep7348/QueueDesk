'use strict';

const staff$ = (selector) => document.querySelector(selector);
const signedOut = staff$('#signed-out');
const signedIn = staff$('#signed-in');
const message = staff$('#staff-message');
let invitationToken = new URLSearchParams(window.location.hash.slice(1)).get('invite');

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store', headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showMessage(text) { message.textContent = text; }

async function loadOwnerTools() {
  const { staff, invites, staffFeedback } = await api('/api/staff');
  const list = staff$('#access-list');
  list.replaceChildren();
  for (const item of [...staff.map((entry) => ({ ...entry, kind: 'staff' })), ...invites.map((entry) => ({ ...entry, kind: 'invite' }))]) {
    const row = document.createElement('div');
    row.className = 'staff-access-row';
    const label = document.createElement('span');
    label.textContent = item.kind === 'staff' ? `${item.email} · active staff` : `${item.email} · invite pending`;
    const revoke = document.createElement('button');
    revoke.type = 'button'; revoke.className = 'mini-button remove'; revoke.textContent = item.kind === 'staff' ? 'Revoke access' : 'Cancel invite';
    revoke.addEventListener('click', async () => {
      if (!window.confirm(`${item.kind === 'staff' ? 'Revoke access for' : 'Cancel invite for'} ${item.email}?`)) return;
      try { await api(`/api/staff/${item.kind === 'staff' ? encodeURIComponent(item.id) : `invites/${encodeURIComponent(item.id)}`}`, { method: 'DELETE' }); await loadOwnerTools(); }
      catch (error) { showMessage(error.message); }
    });
    row.append(label, revoke); list.append(row);
  }
  if (!list.children.length) list.textContent = 'No other staff accounts or pending invites.';
  const queuesResult = await api('/api/queues');
  const feedback = queuesResult.queues.reduce((totals, queue) => ({ close: totals.close + (queue.state.feedback?.close || 0), off: totals.off + (queue.state.feedback?.off || 0) }), { close: 0, off: 0 });
  staff$('#feedback-summary').textContent = `${feedback.close} close · ${feedback.off} off. Ratings are anonymous totals; no customer identity or comment is collected.`;
  const totals = dataDefaults({ staffFeedback });
  staff$('#staff-feedback-summary').textContent = `${totals.clear} clear enough · ${totals.slow} feels slow · ${totals.missing} missing something. Anonymous totals only.`;
}

function dataDefaults(data) { return data.staffFeedback || { clear: 0, slow: 0, missing: 0 }; }

async function showSession(user) {
  signedOut.hidden = true; signedIn.hidden = false;
  staff$('#staff-identity').textContent = user.email;
  staff$('#staff-role').textContent = user.role === 'owner' ? 'Workspace owner' : 'Staff member';
  if (user.role === 'owner') {
    staff$('#owner-tools').hidden = false;
    try { await loadOwnerTools(); } catch (error) { showMessage(error.message); }
  } else staff$('#staff-help').hidden = false;
  showMessage('Signed in.');
}

async function initialize() {
  try {
    const session = await api('/api/auth/session');
    await showSession(session.user);
    return;
  } catch {}
  signedOut.hidden = false;
  if (invitationToken) {
    staff$('#accept-form').hidden = false;
    staff$('#login-form').hidden = true;
    staff$('#accept-email').focus();
  } else {
    let bootstrap;
    try { bootstrap = await api('/api/auth/bootstrap'); }
    catch { signedOut.hidden = true; showMessage('Staff accounts require the QueueDesk Node server. Open the front desk for local-only use.'); return; }
    if (!bootstrap.ownerExists && !bootstrap.setupSecretConfigured) {
      signedOut.hidden = true;
      showMessage('The service operator must configure QUEUEDESK_SETUP_SECRET before the first owner account can be created.');
      return;
    }
    staff$('#setup-form').hidden = !bootstrap.ownerSetupAvailable;
    staff$('#login-form').hidden = bootstrap.ownerSetupAvailable;
    showMessage(bootstrap.ownerSetupAvailable ? 'Owner setup is available. Obtain the setup code from the service operator.' : 'Sign in with your staff account.');
  }
}

staff$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try { const result = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: staff$('#login-email').value, password: staff$('#login-password').value }) }); await showSession(result.user); }
  catch (error) { showMessage(error.message); }
});
staff$('#setup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try { const result = await api('/api/auth/setup', { method: 'POST', body: JSON.stringify({ email: staff$('#setup-email').value, password: staff$('#setup-password').value, setupSecret: staff$('#setup-secret').value }) }); await showSession(result.user); }
  catch (error) { showMessage(error.message); }
});
staff$('#accept-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await api('/api/staff/invites/accept', { method: 'POST', body: JSON.stringify({ token: invitationToken, email: staff$('#accept-email').value, password: staff$('#accept-password').value }) });
    window.history.replaceState(null, '', window.location.pathname); invitationToken = null; await showSession(result.user);
  } catch (error) { showMessage(error.message); }
});
staff$('#invite-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const invite = await api('/api/staff/invites', { method: 'POST', body: JSON.stringify({ email: staff$('#invite-email').value }) });
    const link = `${window.location.origin}${window.location.pathname}#invite=${encodeURIComponent(invite.token)}`;
    const result = staff$('#invite-result'); result.hidden = false; result.textContent = `Share this one-time invite (expires in 24 hours): ${link}`;
    staff$('#invite-email').value = ''; await loadOwnerTools();
  } catch (error) { showMessage(error.message); }
});
staff$('#sign-out').addEventListener('click', async () => { try { await api('/api/auth/logout', { method: 'POST' }); } finally { window.location.reload(); } });
staff$('#signed-in').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-staff-rating]');
  if (!button) return;
  staff$('#staff-feedback-status').textContent = 'Sending…';
  try { await api('/api/staff/feedback', { method: 'POST', body: JSON.stringify({ rating: button.dataset.staffRating }) }); staff$('#staff-feedback-status').textContent = 'Thanks. Your anonymous signal was recorded.'; staff$('#signed-in').querySelectorAll('button[data-staff-rating]').forEach((entry) => { entry.disabled = true; }); }
  catch (error) { staff$('#staff-feedback-status').textContent = error.message; }
});

initialize().catch((error) => showMessage(error.message));
