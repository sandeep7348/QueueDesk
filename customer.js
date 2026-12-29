const CUSTOMER_STORAGE_KEY = 'queuedesk.v1';
const customerDefaults = {
  'General visit': 12,
  Consultation: 20,
  'Follow-up': 10,
  Pickup: 4,
  Other: 12
};
const customer$ = (selector) => document.querySelector(selector);

function customerDuration(state, type) {
  const duration = Number(state.serviceMinutes?.[type] ?? customerDefaults[type] ?? 12);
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

function renderCustomerQueue() {
  const state = readCustomerState();
  const list = customer$('#customer-list');
  const empty = customer$('#customer-empty');
  if (!state) {
    customer$('#customer-serving').textContent = 'Queue not available';
    customer$('#customer-ahead').textContent = '—';
    customer$('#customer-wait').textContent = '—';
    customer$('#customer-updated').textContent = 'Open the front desk on this browser first';
    list.replaceChildren();
    empty.hidden = true;
    return;
  }

  const active = state.people.filter((person) => person && ['waiting', 'serving'].includes(person.status));
  const serving = active.find((person) => person.status === 'serving');
  const waiting = active.filter((person) => person.status === 'waiting').sort((a, b) => a.arrivedAt - b.arrivedAt);
  const startedAt = Number(serving?.startedAt) || Date.now();
  const servingRemaining = serving
    ? Math.max(0, customerDuration(state, serving.type) - Math.floor((Date.now() - startedAt) / 60000))
    : 0;
  const people = [
    ...(serving ? [{ person: serving, status: 'serving' }] : []),
    ...waiting.map((person, index) => ({ person, status: 'waiting', index }))
  ];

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
      ? waiting.slice(0, index).reduce((sum, entry) => sum + customerDuration(state, entry.type), 0)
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

window.addEventListener('storage', (event) => {
  if (event.key === CUSTOMER_STORAGE_KEY || event.key === null) renderCustomerQueue();
});
renderCustomerQueue();
setInterval(renderCustomerQueue, 15000);
