import * as VIAM from '@viamrobotics/sdk';
import { getMultiMachineCredentials } from './auth.js';

// Sim Jam location in the hackathons org. Override with ?location=<id>.
const LOCATION_ID = new URLSearchParams(location.search).get('location') ?? 'npt87cjkka';
const STORE_KEY = `overseer:${LOCATION_ID}`;

const $ = (sel) => document.querySelector(sel);
const machinesEl = $('#machines');
const gridEl = $('#grid');
const pinnedEl = $('#pinned');
const emptyEl = $('#empty');

let robots = [];
let expanded = null; // machine id whose camera list is open
const cameraLists = new Map(); // machineId -> string[] | Error
const connections = new Map(); // machineId -> Promise<{ machine, streams }>
const tiles = new Map(); // "machineId/camera" -> { el, pinned }

const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]'); // [{ key, pinned }]
const save = () =>
  localStorage.setItem(STORE_KEY, JSON.stringify([...tiles].map(([key, t]) => ({ key, pinned: t.pinned }))));

const { credentials } = getMultiMachineCredentials();
const client = await VIAM.createViamClient({ credentials });

function connect(machineId) {
  if (!connections.has(machineId)) {
    const p = client.connectToMachine({ id: machineId }).then((machine) => {
      const streams = new VIAM.StreamClient(machine);
      // After a reconnect the SDK re-adds every stream and a fresh track arrives: rebind it.
      streams.on('track', (e) => {
        const media = e.streams[0];
        if (media) bindStream(`${machineId}/${media.id}`, media);
      });
      machine.on('connectionstatechange', ({ eventType }) => {
        const E = VIAM.MachineConnectionEvent;
        if (eventType === E.RECONNECTING) setMachineStatus(machineId, 'Reconnecting…');
        if (eventType === E.RECONNECTION_FAILED) {
          // SDK gave up; drop this connection so the next attempt dials fresh.
          if (connections.get(machineId) === p) connections.delete(machineId);
          setMachineStatus(machineId, 'Disconnected — click to retry', true);
        }
      });
      return { machine, streams };
    });
    p.catch(() => connections.delete(machineId)); // allow retry
    connections.set(machineId, p);
  }
  return connections.get(machineId);
}

const tilesOf = (machineId) => [...tiles].filter(([k]) => k.startsWith(machineId + '/'));

function setMachineStatus(machineId, text, failed = false) {
  for (const [, t] of tilesOf(machineId)) {
    t.failed = failed;
    t.el.querySelector('.status').textContent = text;
  }
}

function bindStream(key, media) {
  const t = tiles.get(key);
  if (!t) return;
  const video = t.el.querySelector('video');
  if (video.srcObject !== media) video.srcObject = media;
  t.failed = false;
  t.el.querySelector('.status').textContent = '';
}

// Drop the WebRTC connection once nothing on screen needs it.
async function release(machineId) {
  if (expanded === machineId || [...tiles.keys()].some((k) => k.startsWith(machineId + '/'))) return;
  const p = connections.get(machineId);
  connections.delete(machineId);
  (await p?.catch(() => null))?.machine.disconnect();
}

async function loadCameras(machineId) {
  try {
    const { machine } = await connect(machineId);
    const names = await machine.resourceNames();
    cameraLists.set(
      machineId,
      names.filter((r) => r.type === 'component' && r.subtype === 'camera').map((r) => r.name).sort()
    );
  } catch (err) {
    cameraLists.set(machineId, err);
  }
  renderMachines();
}

async function refreshRobots() {
  try {
    const list = await client.appClient.listRobots(LOCATION_ID);
    $('#error').textContent = '';
    robots = list;
    renderMachines();
    // Retry failed tiles once their machine is back (e.g. a dev restarted their sim).
    for (const [key, t] of tiles) if (t.failed && list.some((r) => isOnline(r) && key.startsWith(r.id + '/'))) startStream(key);
  } catch (err) {
    $('#error').textContent = `Failed to load machines: ${err.message}`;
  }
}

// Every location the signed-in user can see, grouped by org.
async function loadLocations() {
  const select = $('#location');
  const orgs = (await client.appClient.listOrganizations()).sort((a, b) => a.name.localeCompare(b.name));
  const results = await Promise.allSettled(orgs.map((o) => client.appClient.listLocations(o.id)));
  const seen = new Set(); // a shared location shows up under several orgs: list it once
  const groups = orgs.map((org, i) => {
    const group = document.createElement('optgroup');
    group.label = org.name;
    const locs = results[i].status === 'fulfilled' ? results[i].value : [];
    for (const loc of locs.sort((a, b) => a.name.localeCompare(b.name))) {
      if (seen.has(loc.id)) continue;
      seen.add(loc.id);
      group.append(new Option(loc.name, loc.id, false, loc.id === LOCATION_ID));
    }
    return group;
  });
  select.replaceChildren(...groups.filter((g) => g.children.length));
  if (!seen.has(LOCATION_ID)) select.prepend(new Option(LOCATION_ID, LOCATION_ID, true, true)); // not listed, e.g. no access
  select.onchange = () => {
    const url = new URL(location.href);
    url.searchParams.set('location', select.value);
    location.assign(url); // full reload: drops every connection and restores that location's saved layout
  };
}

const isOnline = (r) =>
  r.onlineState === VIAM.appApi.OnlineState.ONLINE ||
  (r.lastAccess && Date.now() - Number(r.lastAccess.seconds) * 1000 < 60_000); // fallback if state unset
const robotName = (id) => robots.find((r) => r.id === id)?.name ?? id;

function renderMachines() {
  const q = $('#filter').value.trim().toLowerCase();
  const sorted = robots
    .filter((r) => r.name.toLowerCase().includes(q))
    .sort((a, b) => isOnline(b) - isOnline(a) || a.name.localeCompare(b.name));

  machinesEl.replaceChildren(
    ...sorted.map((r) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      const watching = [...tiles.keys()].filter((k) => k.startsWith(r.id + '/')).length;
      btn.setAttribute('aria-expanded', String(expanded === r.id));
      btn.innerHTML = `<span class="dot ${isOnline(r) ? 'online' : ''}"></span><span></span>${
        watching ? `<span class="count">${watching} 👁</span>` : ''
      }`;
      btn.children[1].textContent = r.name;
      btn.onclick = () => toggleMachine(r.id);
      li.append(btn);

      if (expanded === r.id) {
        const cams = document.createElement('ul');
        cams.className = 'cams';
        const list = cameraLists.get(r.id);
        if (!list) cams.innerHTML = '<li>Connecting…</li>';
        else if (list instanceof Error) cams.innerHTML = `<li>Error: ${escape(list.message)}</li>`;
        else if (!list.length) cams.innerHTML = '<li>No cameras</li>';
        else
          for (const cam of list) {
            const key = `${r.id}/${cam}`;
            const c = document.createElement('li');
            c.innerHTML = `<label><input type="checkbox" ${tiles.has(key) ? 'checked' : ''}/><span></span></label>`;
            c.querySelector('span').textContent = cam;
            c.querySelector('input').onchange = (e) => (e.target.checked ? addTile(key) : removeTile(key));
            cams.append(c);
          }
        li.append(cams);
      }
      return li;
    })
  );
}

function toggleMachine(id) {
  const prev = expanded;
  expanded = expanded === id ? null : id;
  if (prev) release(prev);
  if (expanded) {
    cameraLists.delete(expanded); // always refetch: devs reconfigure their machines
    loadCameras(expanded);
  }
  renderMachines();
}

function addTile(key, pinned = false) {
  if (tiles.has(key)) return;
  const [machineId, camera] = splitKey(key);
  const el = document.createElement('article');
  el.className = 'tile';
  el.innerHTML = `
    <header>
      <span></span>
      <button data-act="pin" aria-pressed="false" title="Pin" aria-label="Pin">📌</button>
      <button data-act="full" title="Fullscreen" aria-label="Fullscreen">⛶</button>
      <button data-act="close" title="Stop watching" aria-label="Stop watching">✕</button>
    </header>
    <video autoplay muted playsinline></video>
    <div class="status">Connecting…</div>`;
  el.querySelector('span').textContent = `${robotName(machineId)} / ${camera}`;
  el.querySelector('[data-act=pin]').onclick = () => setPinned(key, !tiles.get(key).pinned);
  el.querySelector('[data-act=full]').onclick = () => el.querySelector('video').requestFullscreen();
  el.querySelector('[data-act=close]').onclick = () => removeTile(key);
  el.querySelector('.status').onclick = () => tiles.get(key)?.failed && startStream(key);

  tiles.set(key, { el, pinned: false });
  setPinned(key, pinned);
  startStream(key);
  renderMachines();
}

async function startStream(key) {
  const t = tiles.get(key);
  if (!t) return;
  const [machineId, camera] = splitKey(key);
  const status = t.el.querySelector('.status');
  status.textContent = 'Connecting…';
  try {
    const { streams } = await connect(machineId);
    const media = await streams.getStream(camera);
    if (tiles.get(key) !== t) return streams.remove(camera); // closed while connecting
    bindStream(key, media);
  } catch (err) {
    t.failed = true;
    status.textContent = `${err.message ?? err} — click to retry`;
  }
}

async function removeTile(key) {
  const t = tiles.get(key);
  if (!t) return;
  tiles.delete(key);
  t.el.remove();
  updateLayout();
  renderMachines();
  const [machineId, camera] = splitKey(key);
  const conn = await connections.get(machineId)?.catch(() => null);
  await conn?.streams.remove(camera).catch(() => {});
  release(machineId);
}

function setPinned(key, pinned) {
  const t = tiles.get(key);
  t.pinned = pinned;
  t.el.classList.toggle('pinned', pinned);
  t.el.querySelector('[data-act=pin]').setAttribute('aria-pressed', String(pinned));
  (pinned ? pinnedEl : gridEl).append(t.el); // moving a <video> keeps its srcObject
  t.el.querySelector('video').play().catch(() => {});
  updateLayout();
}

function updateLayout() {
  emptyEl.hidden = tiles.size > 0;
  save();
}

const splitKey = (key) => {
  const i = key.indexOf('/');
  return [key.slice(0, i), key.slice(i + 1)];
};
const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

$('#filter').oninput = renderMachines;
// Hide the sidebar so the streams fill the screen; remembered across reloads.
const setCollapsed = (collapsed) => {
  document.body.classList.toggle('collapsed', collapsed);
  localStorage.setItem('overseer:collapsed', collapsed ? '1' : '');
};
setCollapsed(!!localStorage.getItem('overseer:collapsed'));
for (const btn of document.querySelectorAll('.toggle'))
  btn.onclick = () => {
    const collapsed = !document.body.classList.contains('collapsed');
    setCollapsed(collapsed);
    document.querySelector(collapsed ? '#show-sidebar' : '#sidebar .toggle').focus(); // keep keyboard focus on a visible control
  };
loadLocations().catch((err) => ($('#error').textContent = `Failed to load locations: ${err.message}`));
await refreshRobots();
for (const { key, pinned } of saved) addTile(key, pinned);
updateLayout();
setInterval(refreshRobots, 30_000); // online state changes as devs start/stop sims
