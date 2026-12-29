const STORAGE_KEY = 'queuedesk.v1';
const REMOTE_KEY = 'queuedesk.remote.v1';
const $ = (selector) => document.querySelector(selector);
const form = $('#arrival-form');
const queueList = $('#queue-list');
const emptyState = $('#empty-state');
const serviceMinutesInput = $('#service-minutes');
const serviceTypeSelect = $('#service-time-type');
const dialog = $('#clear-dialog');
const shareDialog = $('#share-dialog');
let toastTimer;
let remoteSaveChain = Promise.resolve();
let remoteErrorShown = false;
const DEFAULT_SERVICE_MINUTES = {
  'General visit': 12,
  Consultation: 20,
  'Follow-up': 10,
  Pickup: 4,
  Other: 12
};

function todayKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function freshState() {
  return { date: todayKey(), serviceMinutes: { ...DEFAULT_SERVICE_MINUTES }, served: 0, people: [] };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || saved.date !== todayKey() || !Array.isArray(saved.people)) return freshState();
    const previousAverage = clampMinutes(saved.averageMinutes);
    const serviceMinutes = Object.fromEntries(Object.entries(DEFAULT_SERVICE_MINUTES).map(([type, fallback]) => [
      type,
      clampMinutes(saved.serviceMinutes?.[type] ?? (saved.averageMinutes == null ? fallback : previousAverage))
    ]));
    return {
      date: todayKey(),
      serviceMinutes,
      served: Math.max(0, Number(saved.served) || 0),
      people: saved.people.filter((person) => person && typeof person.id === 'string' && ['waiting', 'serving', 'paused'].includes(person.status))
    };
  } catch {
    return freshState();
  }
}

let state = loadState();

function clampMinutes(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(180, Math.max(1, Math.round(parsed))) : 12;
}

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  const config = readRemoteConfig();
  if (config) queueRemoteSave(config);
}

function readRemoteConfig() {
  try {
    const config = JSON.parse(localStorage.getItem(REMOTE_KEY));
    return config && typeof config.queueId === 'string' && typeof config.adminToken === 'string' && typeof config.publicToken === 'string' ? config : null;
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function formatWait(minutes) {
  if (minutes <= 0) return 'Up next';
  if (minutes < 60) return `~${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `~${hours}h ${remainder}m` : `~${hours}h`;
}

function waitMinutesFor(person) {
  const serving = state.people.find((entry) => entry.status === 'serving');
  let remaining = 0;
  if (serving) {
    const elapsed = Math.floor((Date.now() - serving.startedAt) / 60000);
    remaining = Math.max(0, serviceTimeFor(serving.type, serving) - elapsed);
  }
  if (person.status === 'serving') return 0;
  const waitingBefore = state.people
    .filter((entry) => entry.status === 'waiting' && entry.arrivedAt < person.arrivedAt)
    .reduce((total, entry) => total + serviceTimeFor(entry.type, entry), 0);
  return remaining + waitingBefore;
}

function serviceTimeFor(type, person) {
  if (Number.isInteger(person?.estimateMinutes)) return clampMinutes(person.estimateMinutes);
  return state.serviceMinutes[type] ?? DEFAULT_SERVICE_MINUTES['General visit'];
}

function serializeRemoteState() {
  const ordered = [
    ...state.people.filter((person) => person.status === 'serving'),
    ...state.people.filter((person) => person.status === 'waiting').sort((a, b) => a.arrivedAt - b.arrivedAt),
    ...state.people.filter((person) => person.status === 'paused').sort((a, b) => a.arrivedAt - b.arrivedAt)
  ];
  return {
    served: state.served,
    people: ordered.map((person) => ({
      id: person.id,
      status: person.status,
      duration: serviceTimeFor(person.type, person),
      startedAt: person.status === 'serving' ? person.startedAt : null
    }))
  };
}

function hydrateRemoteState(remoteState) {
  const previousPeople = new Map(state.people.map((person) => [person.id, person]));
  state = {
    ...state,
    served: remoteState.served,
    people: remoteState.people.map((person, index) => {
      const previous = previousPeople.get(person.id);
      return {
        ...previous,
        id: person.id,
        name: previous?.name || '',
        type: previous?.type || 'General visit',
        status: person.status,
        arrivedAt: Date.now() + index,
        startedAt: person.status === 'serving' ? person.startedAt : undefined,
        estimateMinutes: person.duration
      };
    })
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render();
}

function queueRemoteSave(config) {
  const snapshot = serializeRemoteState();
  remoteSaveChain = remoteSaveChain.then(async () => {
    const response = await fetch(`/api/queues/${encodeURIComponent(config.queueId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.adminToken}` },
      body: JSON.stringify({ state: snapshot })
    });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    remoteErrorShown = false;
  }).catch(() => {
    if (!remoteErrorShown) notify('Online sync failed. Check the connection before relying on the shared queue.');
    remoteErrorShown = true;
  });
}

async function restoreRemoteState() {
  const config = readRemoteConfig();
  if (!config) return;
  try {
    const response = await fetch(`/api/queues/${encodeURIComponent(config.queueId)}`, {
      headers: { Authorization: `Bearer ${config.adminToken}` }, cache: 'no-store'
    });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    hydrateRemoteState(await response.json());
    remoteErrorShown = false;
  } catch {
    notify('Could not connect to the shared queue. Local changes are still saved on this device.');
  }
}

function shareUrl(config) {
  return `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}customer.html#${config.publicToken}`;
}

async function openShareDialog() {
  let config = readRemoteConfig();
  if (!config) {
    $('#share-button').disabled = true;
    try {
      const response = await fetch('/api/queues', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: serializeRemoteState() })
      });
      if (!response.ok) throw new Error(`Server returned ${response.status}`);
      const created = await response.json();
      config = { queueId: created.queueId, adminToken: created.adminToken, publicToken: created.publicToken };
      localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
      remoteErrorShown = false;
    } catch {
      notify('Live sharing needs the QueueDesk server. This page is not connected to a shared backend.');
      $('#share-button').disabled = false;
      return;
    }
    $('#share-button').disabled = false;
  }
  $('#share-url').value = shareUrl(config);
  if (typeof shareDialog.showModal === 'function') shareDialog.showModal();
  else window.prompt('Copy this customer queue link:', $('#share-url').value);
}

async function revealSharingWhenServerIsAvailable() {
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    if (response.ok) $('#share-button').hidden = false;
  } catch {
    // Static-only mode remains available when no API server is present.
  }
}

function render() {
  const waiting = state.people.filter((person) => person.status === 'waiting');
  const serving = state.people.find((person) => person.status === 'serving');
  const activePeople = state.people.filter((person) => person.status !== 'paused').sort((a, b) => {
    if (a.status === 'serving') return -1;
    if (b.status === 'serving') return 1;
    return a.arrivedAt - b.arrivedAt;
  });
  const pausedPeople = state.people.filter((person) => person.status === 'paused');
  $('#waiting-count').textContent = waiting.length;
  $('#serving-count').textContent = serving ? '1' : '0';
  $('#serving-foot').textContent = serving ? `${serving.name || 'Guest'} · ${serving.type}` : 'ready when you are';
  $('#served-count').textContent = state.served;
  $('#heading-count').textContent = activePeople.length;
  const selectedServiceType = serviceTypeSelect.value || 'General visit';
  serviceMinutesInput.value = serviceTimeFor(selectedServiceType);
  emptyState.hidden = state.people.length > 0;
  const activeRows = activePeople.map((person, index) => {
    const isServing = person.status === 'serving';
    const label = person.name ? escapeHtml(person.name) : 'Guest';
    const elapsed = isServing ? Math.max(0, Math.floor((Date.now() - person.startedAt) / 60000)) : null;
    const timeLabel = isServing ? `Serving · ${elapsed} min` : `Wait ${formatWait(waitMinutesFor(person))}`;
    const action = `<button class="mini-button primary" data-action="${isServing ? 'done' : 'start'}" data-id="${person.id}" ${!isServing && serving ? 'disabled title="Finish the current visit first"' : ''}>${isServing ? 'Done ✓' : 'Start'}</button><button class="mini-button pause" data-action="pause" data-id="${person.id}">Pause</button>`;
    return `<article class="queue-row ${isServing ? 'is-serving' : ''}">
      <div class="queue-number">${isServing ? '●' : String(index + 1).padStart(2, '0')}</div>
      <div class="person-info"><div class="person-title">${label}</div><div class="person-subtitle">${escapeHtml(person.type)} · ${isServing ? 'In service' : 'Arrived ' + new Date(person.arrivedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div>
      <div class="person-wait"><strong>${timeLabel}</strong><small>${isServing ? 'in progress' : 'estimated wait'}</small></div>
      <div class="queue-actions">${action}<button class="mini-button remove" data-action="remove" data-id="${person.id}" aria-label="Remove ${label} from queue">×</button></div>
    </article>`;
  }).join('');
  const pausedRows = pausedPeople.map((person) => {
    const label = person.name ? escapeHtml(person.name) : 'Guest';
    return `<article class="queue-row is-paused">
      <div class="queue-number">Ⅱ</div>
      <div class="person-info"><div class="person-title">${label}</div><div class="person-subtitle">${escapeHtml(person.type)} · On hold</div></div>
      <div class="person-wait"><strong>Paused</strong><small>resume to rejoin</small></div>
      <div class="queue-actions"><button class="mini-button primary" data-action="resume" data-id="${person.id}">Resume ↗</button><button class="mini-button remove" data-action="remove" data-id="${person.id}" aria-label="Remove ${label} from queue">×</button></div>
    </article>`;
  }).join('');
  queueList.innerHTML = `${activeRows}${pausedRows ? `<div class="paused-heading">ON HOLD <span>${pausedPeople.length}</span></div>${pausedRows}` : ''}`;
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 2400);
}

function addPerson(name, type) {
  state.people.push({ id: crypto.randomUUID(), name: name.trim().slice(0, 32), type, status: 'waiting', arrivedAt: Date.now() });
  save();
  render();
  notify(`${name.trim() || 'Guest'} added to the line`);
}

function runDemo() {
  const now = Date.now();
  state = {
    date: todayKey(), serviceMinutes: { ...DEFAULT_SERVICE_MINUTES }, served: 3,
    people: [
      { id: crypto.randomUUID(), name: 'Ari', type: 'Consultation', status: 'serving', arrivedAt: now - 2800000, startedAt: now - 7 * 60000 },
      { id: crypto.randomUUID(), name: 'Mina', type: 'Follow-up', status: 'waiting', arrivedAt: now - 16 * 60000 },
      { id: crypto.randomUUID(), name: 'J.', type: 'Pickup', status: 'waiting', arrivedAt: now - 8 * 60000 },
      { id: crypto.randomUUID(), name: 'Dev', type: 'General visit', status: 'waiting', arrivedAt: now - 3 * 60000 }
    ]
  };
  save(); render(); notify('Sample queue loaded. Edit or clear it anytime.');
}

function clearShift() {
  state = freshState();
  save(); render();
  notify('Queue cleared for a fresh shift');
}

$('#today-label').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('#person-name').value.trim();
  addPerson(name, $('#visit-type').value);
  form.reset();
  $('#person-name').focus();
});
$('#empty-add-button').addEventListener('click', () => $('#person-name').focus());
$('#demo-button').addEventListener('click', runDemo);
$('#share-button').addEventListener('click', openShareDialog);
$('#close-share').addEventListener('click', () => shareDialog.close());
$('#copy-share').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#share-url').value);
    notify('Customer link copied');
  } catch {
    $('#share-url').select();
    notify('Select and copy the customer link');
  }
});
$('#reset-demo-button').addEventListener('click', () => { clearShift(); });
$('#clear-button').addEventListener('click', () => {
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else if (window.confirm('Clear everyone from today’s queue?')) clearShift();
});
$('#cancel-clear').addEventListener('click', () => dialog.close());
$('#confirm-clear').addEventListener('click', () => { dialog.close(); clearShift(); });
serviceTypeSelect.addEventListener('change', () => render());
serviceMinutesInput.addEventListener('change', () => {
  const type = serviceTypeSelect.value;
  state.serviceMinutes[type] = clampMinutes(serviceMinutesInput.value);
  save(); render(); notify(`${type}: ${state.serviceMinutes[type]} minutes per visit`);
});
queueList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const person = state.people.find((entry) => entry.id === button.dataset.id);
  if (!person) return;
  if (button.dataset.action === 'start') {
    state.people.forEach((entry) => { if (entry.status === 'serving') entry.status = 'waiting'; });
    person.status = 'serving';
    person.startedAt = Date.now();
    notify(`${person.name || 'Guest'} is now being served`);
  } else if (button.dataset.action === 'pause') {
    person.status = 'paused';
    delete person.startedAt;
    notify(`${person.name || 'Guest'} moved to on hold`);
  } else if (button.dataset.action === 'resume') {
    person.status = 'waiting';
    person.arrivedAt = Date.now();
    notify(`${person.name || 'Guest'} rejoined at the end of the line`);
  } else if (button.dataset.action === 'done') {
    state.people = state.people.filter((entry) => entry.id !== person.id);
    state.served += 1;
    notify(`${person.name || 'Guest'} marked as served`);
  } else {
    state.people = state.people.filter((entry) => entry.id !== person.id);
    notify('Removed from queue');
  }
  save(); render();
});

render();
restoreRemoteState();
revealSharingWhenServerIsAvailable();
setInterval(render, 30000);
