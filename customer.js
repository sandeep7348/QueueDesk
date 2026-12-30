const CUSTOMER_STORAGE_KEY = 'queuedesk.v1';
const customerDefaults = {
  'General visit': 12,
  Consultation: 20,
  'Follow-up': 10,
  Pickup: 4,
  Other: 12
};
const customer$ = (selector) => document.querySelector(selector);

function customerDuration(state, type, person) {
  const duration = Number(person?.duration ?? person?.estimateMinutes ?? state.serviceMinutes?.[type] ?? customerDefaults[type] ?? 12);
  return Number.isFinite(duration) ? Math.min(180, Math.max(1, Math.round(duration))) : 12;
}

function customerFormatWait(minutes) {
  if (minutes <= 0) return 'Up next';
  if (minutes < 60) return `~${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `~${hours}h ${remainder}m` : `~${hours}h`;
}

function readCustomerState() {
  try {
    const state = JSON.parse(localStorage.getItem(CUSTOMER_STORAGE_KEY));
    if (!state || !Array.isArray(state.people)) return null;
    return state;
  } catch {
    return null;
  }
}

function renderCustomerState(state) {
  const list = customer$('#customer-list');
  const empty = customer$('#customer-empty');
  const active = state.people.filter((person) => person && ['waiting', 'serving'].includes(person.status));
  const serving = active.find((person) => person.status === 'serving');
  const waiting = active.filter((person) => person.status === 'waiting').sort((a, b) => a.arrivedAt - b.arrivedAt);
  const startedAt = Number(serving?.startedAt) || Date.now();
  const servingRemaining = serving
    ? Math.max(0, customerDuration(state, serving.type, serving) - Math.floor(((Number(serving.elapsedMs) || 0) + Date.now() - startedAt) / 60000))
    : 0;
  const people = [
    ...(serving ? [{ person: serving, status: 'serving' }] : []),
    ...waiting.map((person, index) => ({ person, status: 'waiting', index }))
  ];

  const checkInsOpen = state.open !== false;
  customer$('#customer-status').textContent = checkInsOpen ? 'LIVE QUEUE' : 'CHECK-INS CLOSED';
  customer$('#customer-live-dot').hidden = !checkInsOpen;
  customer$('#customer-title').textContent = checkInsOpen ? 'The line is moving.' : 'Check-ins are closed for now.';
  customer$('#customer-note').textContent = checkInsOpen
    ? 'Estimates use typical visit times and can change. Please stay nearby and listen for your number.'
    : 'The front desk is not taking new arrivals. Existing queue positions and estimates are shown below.';

  customer$('#customer-serving').textContent = serving ? 'In service' : 'No one yet';
  customer$('#customer-ahead').textContent = String(waiting.length);
  customer$('#customer-wait').textContent = serving
    ? customerFormatWait(servingRemaining)
    : waiting.length ? customerFormatWait(0) : 'No wait';
  customer$('#customer-updated').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  empty.hidden = people.length > 0;
  list.hidden = people.length === 0;
  list.innerHTML = people.map(({ person, status, index }) => {
    const waitingAheadMinutes = status === 'waiting'
      ? waiting.slice(0, index).reduce((sum, entry) => sum + customerDuration(state, entry.type, entry), 0)
      : 0;
    const estimate = status === 'serving' ? 'Serving now' : customerFormatWait(servingRemaining + waitingAheadMinutes);
    const position = index + (serving ? 2 : 1);
    return `<article class="customer-row ${status === 'serving' ? 'customer-row-serving' : ''}">
      <span class="customer-number">${status === 'serving' ? '●' : String(position).padStart(2, '0')}</span>
      <span class="customer-person"><strong>${status === 'serving' ? 'Now serving' : `Queue ${String(position).padStart(2, '0')}`}</strong><small>${status === 'serving' ? 'In service' : 'Waiting'}</small></span>
      <span class="customer-estimate"><strong>${estimate}</strong><small>estimated</small></span>
    </article>`;
  }).join('');
}

function renderUnavailable(message) {
  customer$('#customer-status').textContent = 'QUEUE UNAVAILABLE';
  customer$('#customer-live-dot').hidden = true;
  customer$('#customer-title').textContent = 'Queue not available';
  customer$('#customer-serving').textContent = 'Queue not available';
  customer$('#customer-ahead').textContent = '—';
  customer$('#customer-wait').textContent = '—';
  customer$('#customer-updated').textContent = message;
  customer$('#customer-list').replaceChildren();
  customer$('#customer-empty').hidden = true;
}

const shareToken = window.location.hash.slice(1);
const feedbackPanel = customer$('#estimate-feedback');
if (shareToken && feedbackPanel) feedbackPanel.hidden = false;
if (feedbackPanel) feedbackPanel.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-rating]');
  if (!button || button.disabled || !shareToken) return;
  button.disabled = true;
  try {
    const response = await fetch('/api/public/feedback', { method: 'POST', headers: { Authorization: `Bearer ${shareToken}`, 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ rating: button.dataset.rating }) });
    if (!response.ok) throw new Error(response.status === 404 ? 'This queue link has expired.' : 'Could not send feedback. Try again later.');
    customer$('#feedback-status').textContent = 'Thanks. Your anonymous rating was recorded.';
    feedbackPanel.querySelectorAll('button').forEach((entry) => { entry.disabled = true; });
  } catch (error) { button.disabled = false; customer$('#feedback-status').textContent = error.message; }
});
let remoteReadPending = false;
async function renderCustomerQueue() {
  if (!shareToken) {
    const state = readCustomerState();
    if (state) renderCustomerState(state);
    else renderUnavailable('Open the front desk on this browser first');
    return;
  }
  if (remoteReadPending) return;
  remoteReadPending = true;
  try {
    const response = await fetch('/api/public', {
      headers: { Authorization: `Bearer ${shareToken}` }, cache: 'no-store'
    });
    if (!response.ok) throw new Error(response.status === 404 ? 'This shared queue link expired or is invalid.' : 'Waiting for the shared queue server…');
    renderCustomerState(await response.json());
  } catch (error) {
    renderUnavailable(error.message || 'Waiting for the shared queue server…');
  } finally {
    remoteReadPending = false;
  }
}

window.addEventListener('storage', (event) => {
  if (!shareToken && (event.key === CUSTOMER_STORAGE_KEY || event.key === null)) renderCustomerQueue();
});
renderCustomerQueue();
setInterval(renderCustomerQueue, shareToken ? 2000 : 15000);
