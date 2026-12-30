const STORAGE_KEY = 'queuedesk.v1';
const REMOTE_KEY = 'queuedesk.remote.v1';
const METRICS_KEY = 'queuedesk.service-metrics.v1';
const WAIT_METRICS_KEY = 'queuedesk.wait-metrics.v1';
const DAILY_REPORT_KEY = 'queuedesk.daily-report.v1';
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
let remoteWritesPending = 0;
let remoteReadPending = false;
let localStateVersion = 0;
let remoteErrorShown = false;
let currentStaff = null;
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
  return { date: todayKey(), serviceMinutes: { ...DEFAULT_SERVICE_MINUTES }, open: true, served: 0, people: [] };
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
      open: saved.open !== false,
      served: Math.max(0, Number(saved.served) || 0),
      people: saved.people.filter((person) => person && typeof person.id === 'string' && ['waiting', 'serving', 'paused'].includes(person.status)).map((person) => ({ ...person, elapsedMsBeforePause: Math.max(0, Number(person.elapsedMsBeforePause) || 0) }))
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
  localStateVersion += 1;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  const config = readRemoteConfig();
  if (config) queueRemoteSave(config);
}

function readRemoteConfig() {
  try {
    const config = JSON.parse(localStorage.getItem(REMOTE_KEY));
    return config && typeof config.queueId === 'string' && typeof config.publicToken === 'string' ? config : null;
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
    const elapsed = Math.floor(((serving.elapsedMsBeforePause || 0) + Date.now() - serving.startedAt) / 60000);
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
    open: state.open !== false,
    served: state.served,
    people: ordered.map((person) => ({
      id: person.id,
      status: person.status,
      duration: serviceTimeFor(person.type, person),
      startedAt: person.status === 'serving' ? person.startedAt : null,
      elapsedMs: person.elapsedMsBeforePause || 0
    }))
  };
}

function hydrateRemoteState(remoteState) {
  const previousPeople = new Map(state.people.map((person) => [person.id, person]));
  state = {
    ...state,
    open: remoteState.open !== false,
    served: remoteState.served,
    feedback: remoteState.feedback || { close: 0, off: 0 },
    people: remoteState.people.map((person, index) => {
      const previous = previousPeople.get(person.id);
      return {
        ...previous,
        id: person.id,
        name: previous?.name || '',
        type: previous?.type || 'General visit',
        metricTypeKnown: Boolean(previous),
        status: person.status,
        arrivedAt: previous?.arrivedAt ?? Date.now() + index,
        startedAt: person.status === 'serving' ? person.startedAt : undefined,
        elapsedMsBeforePause: person.elapsedMs || 0,
        estimateMinutes: person.duration
      };
    })
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render();
}

function queueRemoteSave(config) {
  const snapshot = serializeRemoteState();
  remoteWritesPending += 1;
  remoteSaveChain = remoteSaveChain.then(async () => {
    const response = await fetch(`/api/queues/${encodeURIComponent(config.queueId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ state: snapshot })
    });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    remoteErrorShown = false;
  }).catch(() => {
    if (!remoteErrorShown) notify('Online sync failed. Check the connection before relying on the shared queue.');
    remoteErrorShown = true;
  }).finally(() => {
    remoteWritesPending = Math.max(0, remoteWritesPending - 1);
  });
}

async function syncRemoteQueue() {
  const config = readRemoteConfig();
  if (!currentStaff || !config || remoteReadPending || remoteWritesPending) return;
  remoteReadPending = true;
  const startingVersion = localStateVersion;
  try {
    const response = await fetch('/api/queues', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    const result = await response.json();
    const queue = result.queues.find((entry) => entry.queueId === config.queueId);
    if (!queue || startingVersion !== localStateVersion || remoteWritesPending) return;
    const remoteSnapshot = {
      open: queue.state.open !== false,
      served: queue.state.served,
      people: queue.state.people
    };
    if (JSON.stringify(remoteSnapshot) !== JSON.stringify(serializeRemoteState())) hydrateRemoteState(queue.state);
    remoteErrorShown = false;
  } catch {
    if (!remoteErrorShown) notify('Could not refresh the shared queue. Check the connection before relying on another device’s updates.');
    remoteErrorShown = true;
  } finally {
    remoteReadPending = false;
  }
}

async function restoreRemoteState() {
  try {
    const sessionResponse = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    if (!sessionResponse.ok) return;
    currentStaff = (await sessionResponse.json()).user;
    $('#staff-link').textContent = `Staff: ${currentStaff.email}`;
    $('#privacy-state').textContent = 'Shared queue connected';
    $('#share-button').textContent = 'Enable live sharing';
    const response = await fetch('/api/queues', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    const result = await response.json();
    let config = readRemoteConfig();
    const existing = config && result.queues.find((queue) => queue.queueId === config.queueId);
    if (!existing && result.queues[0]) {
      config = { queueId: result.queues[0].queueId, publicToken: config?.publicToken || '' };
      localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
    }
    if (!config && result.queues[0]) config = { queueId: result.queues[0].queueId, publicToken: '' };
    if (config) {
      const queue = result.queues.find((entry) => entry.queueId === config.queueId);
      if (queue) hydrateRemoteState(queue.state);
      else localStorage.removeItem(REMOTE_KEY);
      if (!existing && queue) localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
    }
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
    if (!currentStaff) {
      notify('Sign in as staff before enabling live sharing.');
      window.location.href = 'staff.html';
      return;
    }
    $('#share-button').disabled = true;
    try {
      const response = await fetch('/api/queues', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ state: serializeRemoteState() })
      });
      if (!response.ok) throw new Error(`Server returned ${response.status}`);
      const created = await response.json();
      config = { queueId: created.queueId, publicToken: created.publicToken };
      localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
      remoteErrorShown = false;
    } catch {
      notify('Live sharing needs the QueueDesk server. This page is not connected to a shared backend.');
      $('#share-button').disabled = false;
      return;
    }
    $('#share-button').disabled = false;
  }
  if (!config.publicToken && currentStaff?.role === 'owner') {
    const rotated = await fetch(`/api/queues/${encodeURIComponent(config.queueId)}/rotate-link`, { method: 'POST', credentials: 'same-origin' });
    if (!rotated.ok) return notify('Owner access is required to create the customer link.');
    config.publicToken = (await rotated.json()).publicToken;
    localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
  }
  if (!config.publicToken) return notify('Ask the owner to create or replace the customer link.');
  $('#share-url').value = shareUrl(config);
  $('#replace-share').hidden = currentStaff?.role !== 'owner';
  if (typeof shareDialog.showModal === 'function') shareDialog.showModal();
  else window.prompt('Copy this customer queue link:', $('#share-url').value);
}

async function replaceCustomerLink() {
  const config = readRemoteConfig();
  if (!config || currentStaff?.role !== 'owner') return;
  if (!window.confirm('Replace the customer link? Anyone using the old link will lose access.')) return;
  const response = await fetch(`/api/queues/${encodeURIComponent(config.queueId)}/rotate-link`, { method: 'POST', credentials: 'same-origin' });
  if (!response.ok) return notify('Could not replace the customer link.');
  config.publicToken = (await response.json()).publicToken;
  localStorage.setItem(REMOTE_KEY, JSON.stringify(config));
  $('#share-url').value = shareUrl(config);
  notify('Old customer link revoked; new link ready.');
}

function recordCompletedDuration(person) {
  if (person.demo || person.metricTypeKnown === false) return;
  const activeMs = person.status === 'serving' && person.startedAt ? Date.now() - person.startedAt : 0;
  const completedMinutes = clampMinutes(Math.round(((person.elapsedMsBeforePause || 0) + activeMs) / 60000));
  let metrics = {};
  try { metrics = JSON.parse(localStorage.getItem(METRICS_KEY)) || {}; } catch { metrics = {}; }
  const samples = Array.isArray(metrics[person.type]) ? metrics[person.type] : [];
  samples.push(completedMinutes);
  metrics[person.type] = samples.slice(-30);
  localStorage.setItem(METRICS_KEY, JSON.stringify(metrics));
  if (metrics[person.type].length >= 3) {
    state.serviceMinutes[person.type] = clampMinutes(Math.round(metrics[person.type].reduce((sum, value) => sum + value, 0) / metrics[person.type].length));
  }
}

function recordWaitAccuracy(person) {
  if (!person.waitPredictionTracked || person.demo || person.metricTypeKnown === false || !Number.isFinite(person.predictedWaitMinutes) || !Number.isFinite(person.arrivedAt)) return;
  const actualMinutes = Math.max(0, Math.round((Date.now() - person.arrivedAt) / 60000));
  const waitError = actualMinutes - person.predictedWaitMinutes;
  let metrics = {};
  try { metrics = JSON.parse(localStorage.getItem(WAIT_METRICS_KEY)) || {}; } catch { metrics = {}; }
  const samples = Array.isArray(metrics[person.type]) ? metrics[person.type] : [];
  samples.push({ date: todayKey(), actualMinutes, absoluteError: Math.abs(waitError), signedError: waitError });
  metrics[person.type] = samples.slice(-30);
  localStorage.setItem(WAIT_METRICS_KEY, JSON.stringify(metrics));
}

function loadDailyReport() {
  try {
    const report = JSON.parse(localStorage.getItem(DAILY_REPORT_KEY));
    if (report?.date === todayKey()) {
      return {
        date: report.date,
        arrivals: Math.max(0, Number(report.arrivals) || 0),
        visitsServed: Math.max(0, Number(report.visitsServed) || 0)
      };
    }
  } catch {}
  return { date: todayKey(), arrivals: 0, visitsServed: 0 };
}

function saveDailyReport(report) {
  localStorage.setItem(DAILY_REPORT_KEY, JSON.stringify(report));
}

function recordLocalArrival() {
  const report = loadDailyReport();
  report.arrivals += 1;
  saveDailyReport(report);
}

function recordLocalServedVisit() {
  const report = loadDailyReport();
  report.visitsServed += 1;
  saveDailyReport(report);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function buildDailyReportCsv() {
  const report = loadDailyReport();
  let metrics = {};
  try { metrics = JSON.parse(localStorage.getItem(WAIT_METRICS_KEY)) || {}; } catch {}
  const header = ['date', 'scope', 'arrivals', 'visits_served', 'visit_type', 'wait_samples', 'average_actual_wait_minutes', 'average_absolute_estimate_error_minutes'];
  const rows = [header, ...Object.keys(DEFAULT_SERVICE_MINUTES).map((type) => {
    const samples = (Array.isArray(metrics[type]) ? metrics[type] : []).filter((sample) => sample?.date === report.date && Number.isFinite(sample.actualMinutes) && Number.isFinite(sample.absoluteError));
    const average = (key) => samples.length ? Math.round(samples.reduce((sum, sample) => sum + sample[key], 0) / samples.length) : '';
    return [report.date, 'this browser', report.arrivals, report.visitsServed, type, samples.length, average('actualMinutes'), average('absoluteError')];
  })];
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function downloadDailyReport() {
  const blob = new Blob([buildDailyReportCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `queuedesk-summary-${todayKey()}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  notify('Today’s local report downloaded');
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
  const checkInToggle = $('#checkin-toggle');
  const checkInsOpen = state.open !== false;
  checkInToggle.textContent = checkInsOpen ? 'Close check-ins' : 'Reopen check-ins';
  checkInToggle.setAttribute('aria-pressed', String(!checkInsOpen));
  form.querySelector('button[type="submit"]').disabled = !checkInsOpen;
  $('#waiting-count').textContent = waiting.length;
  $('#serving-count').textContent = serving ? '1' : '0';
  $('#serving-foot').textContent = serving ? `${serving.name || 'Guest'} · ${serving.type}` : 'ready when you are';
  $('#served-count').textContent = state.served;
  $('#heading-count').textContent = activePeople.length;
  const selectedServiceType = serviceTypeSelect.value || 'General visit';
  serviceMinutesInput.value = serviceTimeFor(selectedServiceType);
  let samples = [];
  try { samples = JSON.parse(localStorage.getItem(METRICS_KEY))?.[selectedServiceType] || []; } catch { samples = []; }
  $('#service-time-foot').textContent = samples.length >= 3 ? `updated from ${samples.length} completed visits on this device (last 30)` : `${samples.length}/3 completed visits on this device before adjustment`;
  let waitSamples = [];
  try { waitSamples = JSON.parse(localStorage.getItem(WAIT_METRICS_KEY))?.[selectedServiceType] || []; } catch { waitSamples = []; }
  if (waitSamples.length) {
    const averageError = Math.round(waitSamples.reduce((sum, sample) => sum + Number(sample.absoluteError || 0), 0) / waitSamples.length);
    $('#wait-accuracy-foot').textContent = `Average wait error: ${averageError} min across ${waitSamples.length} served visits`;
  } else {
    $('#wait-accuracy-foot').textContent = 'No measured waits for this type yet';
  }
  emptyState.hidden = state.people.length > 0;
  const activeRows = activePeople.map((person, index) => {
    const isServing = person.status === 'serving';
    const label = person.name ? escapeHtml(person.name) : 'Guest';
    const elapsed = isServing ? Math.max(0, Math.floor(((person.elapsedMsBeforePause || 0) + Date.now() - person.startedAt) / 60000)) : null;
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
  if (state.open === false) {
    notify('Check-ins are closed. Reopen them before adding arrivals.');
    return;
  }
  const person = { id: crypto.randomUUID(), name: name.trim().slice(0, 32), type, status: 'waiting', arrivedAt: Date.now() };
  state.people.push(person);
  person.predictedWaitMinutes = waitMinutesFor(person);
  person.waitPredictionTracked = true;
  recordLocalArrival();
  save();
  render();
  notify(`${name.trim() || 'Guest'} added to the line`);
}

function runDemo() {
  const now = Date.now();
  state = {
    date: todayKey(), serviceMinutes: { ...DEFAULT_SERVICE_MINUTES }, served: 3,
    open: true,
    people: [
      { id: crypto.randomUUID(), name: 'Ari', type: 'Consultation', status: 'serving', arrivedAt: now - 2800000, startedAt: now - 7 * 60000, demo: true },
      { id: crypto.randomUUID(), name: 'Mina', type: 'Follow-up', status: 'waiting', arrivedAt: now - 16 * 60000, demo: true },
      { id: crypto.randomUUID(), name: 'J.', type: 'Pickup', status: 'waiting', arrivedAt: now - 8 * 60000, demo: true },
      { id: crypto.randomUUID(), name: 'Dev', type: 'General visit', status: 'waiting', arrivedAt: now - 3 * 60000, demo: true }
    ]
  };
  save(); render(); notify('Sample queue loaded. Edit or clear it anytime.');
}

function clearShift() {
  state = freshState();
  save(); render();
  notify('Queue cleared for a fresh shift');
}

function toggleCheckIns() {
  state.open = state.open === false;
  save();
  render();
  notify(state.open ? 'Check-ins reopened' : 'Check-ins closed; the existing line can continue');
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
$('#checkin-toggle').addEventListener('click', toggleCheckIns);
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
$('#replace-share').addEventListener('click', replaceCustomerLink);
$('#reset-demo-button').addEventListener('click', () => { clearShift(); });
$('#download-report-button').addEventListener('click', downloadDailyReport);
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
    recordWaitAccuracy(person);
    state.people.forEach((entry) => { if (entry.status === 'serving') entry.status = 'waiting'; });
    person.status = 'serving';
    person.startedAt = Date.now();
    notify(`${person.name || 'Guest'} is now being served`);
  } else if (button.dataset.action === 'pause') {
    if (person.status === 'serving' && person.startedAt) person.elapsedMsBeforePause = (person.elapsedMsBeforePause || 0) + Date.now() - person.startedAt;
    person.status = 'paused';
    delete person.startedAt;
    notify(`${person.name || 'Guest'} moved to on hold`);
  } else if (button.dataset.action === 'resume') {
    person.status = 'waiting';
    person.arrivedAt = Date.now();
    person.predictedWaitMinutes = waitMinutesFor(person);
    person.waitPredictionTracked = true;
    notify(`${person.name || 'Guest'} rejoined at the end of the line`);
  } else if (button.dataset.action === 'done') {
    recordCompletedDuration(person);
    if (!person.demo) recordLocalServedVisit();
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
setInterval(syncRemoteQueue, 2000);
revealSharingWhenServerIsAvailable();
setInterval(render, 30000);
