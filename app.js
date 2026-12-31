// The LiveKit browser SDK: use the bundled copy when it is present, otherwise the CDN.
let LK;
try {
  LK = await import('./livekit-client.esm.mjs');
} catch (e) {
  LK = await import('https://cdn.jsdelivr.net/npm/livekit-client@2.26.3/dist/livekit-client.esm.mjs');
}
const { Room, RoomEvent, Track, VideoPresets, ConnectionState } = LK;

const $ = (id) => document.getElementById(id);

const state = {
  room: null,
  role: 'student',
  identity: '',
  name: '',
  roomName: 'main',
  wsUrl: '',
  token: '',
  micAllowed: false,
  handUp: false,
  speakers: [],
  tiles: new Map(),
  hands: new Set(),
  screen: null,
  question: null,
  myAnswer: null,
  answers: {},
  board: { strokes: [], color: '#1f2937', width: 4, drawing: null },
  staffCode: '',
  classCode: null,
  wasAllowed: false,
};

const COLORS = ['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#ca8a04', '#7c3aed'];
window.__lc = state; // debug/QA hook (holds nothing beyond this browser's own session)
const isStaff = () => state.role === 'host' || state.role === 'teacher';

/* ------------------------------- utils ------------------------------- */
function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

const ICONS = {
  mic: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/><path d="M17 11a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2z"/>',
  micOff: '<path d="M3.3 2 2 3.3 8 9.3V11a4 4 0 0 0 6 3.5l1.2 1.2A6 6 0 0 1 7 11H5a8 8 0 0 0 6 7.7V21h2v-2.3c.8-.2 1.6-.5 2.3-.9l3.4 3.4 1.3-1.3L3.3 2z"/><path d="M15.6 11.8 17 11h2a7 7 0 0 1-2.3 4.6l-1.1-1.1z"/><path d="M12 2a3 3 0 0 1 3 3v3.2l-3-3V5a1 1 0 0 0-1-1 1 1 0 0 0-.7.3L9.2 3.2A3 3 0 0 1 12 2z"/>',
  cam: '<path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z"/>',
  camOff: '<path d="M3.3 2 2 3.3 6.7 8H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 .9-.6l3.8 3.8 1.3-1.3L3.3 2zM16 12.2V7a1 1 0 0 0-1-1H9.8l8.5 8.5z"/><path d="M21 7.5v9l-3-3V8.5l3-1z"/>',
  screen: '<path d="M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v2h3v2H7v-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v9h16V6H4z"/>',
  hand: '<path d="M8.5 21a6.5 6.5 0 0 1-6.5-6.5v-3a1.6 1.6 0 0 1 3.2 0v2.3h.3V4.4a1.6 1.6 0 0 1 3.2 0v6.6h.3V2.9a1.6 1.6 0 0 1 3.2 0v8.1h.3V5.2a1.6 1.6 0 0 1 3.2 0V14a7 7 0 0 1-7 7z"/>',
  muteAll: '<path d="M3 10v4h3l4 3.5v-11L6 10H3z"/><path d="M13.5 8.5 12 10l2 2-2 2 1.5 1.5 2-2 2 2L19 14l-2-2 2-2-1.5-1.5-2 2-2-2z"/>',
  power: '<path d="M11 2h2v10h-2z"/><path d="M7.5 4.9 6 6.4a8 8 0 1 0 12 0l-1.5-1.5a6 6 0 1 1-9 0z"/>',
  lock: '<path d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 0 1 6 0v3z"/>',
  speaker: '<path d="M3 10v4h3l4 3.5v-11L6 10H3z"/><path d="M14 8.2v7.6a4.5 4.5 0 0 0 0-7.6zM14 4.5v2.1a7 7 0 0 1 0 10.8v2.1a9 9 0 0 0 0-15z"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function initial(name) {
  return (String(name || '?').trim()[0] || '?').toUpperCase();
}

async function api(path, body, withAuth = false) {
  const headers = { 'content-type': 'application/json' };
  if (withAuth) headers.authorization = 'Bearer ' + state.token;
  const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  let data = {};
  try {
    data = await res.json();
  } catch (_) {}
  return { ok: res.ok, status: res.status, data };
}

/* ------------------------------- join ------------------------------- */
function readUrl() {
  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || 'main').slice(0, 40);
  const hash = (location.hash || '').replace(/^#/, '');
  let role = null;
  let code = '';
  if (hash.startsWith('host=')) {
    role = 'host';
    code = decodeURIComponent(hash.slice(5));
  } else if (hash.startsWith('teacher=')) {
    role = 'teacher';
    code = decodeURIComponent(hash.slice(8));
  }
  return { room, role, code };
}

function savedRoom() {
  return localStorage.getItem('lc_room') || '';
}

function savedJoinCode(room) {
  return localStorage.getItem('lc_joincode_' + room) || '';
}

function showFirstTime() {
  $('returning').classList.add('hidden');
  $('firstTime').classList.remove('hidden');
  $('nameInput').focus();
}

function showReturning(name, room) {
  const code = savedJoinCode(room);
  $('hiName').textContent = 'Hi ' + name;
  $('roomLine').textContent = 'Room: ' + room + (code ? ' · code saved' : '');
  $('returning').classList.remove('hidden');
  $('firstTime').classList.add('hidden');
}

function initJoin() {
  const joinBtn = $('joinBtn');
  joinBtn.disabled = false;
  joinBtn.textContent = 'Join class';
  const { room, role, code } = readUrl();
  const name = localStorage.getItem('lc_name') || '';
  const known = (new URLSearchParams(location.search).get('room') || savedRoom() || 'main').slice(0, 40);
  state.roomName = known;
  $('roomInput').value = known;
  $('nameInput').value = name;

  if (role && code) {
    // staff link
    $('staffBox').classList.remove('hidden');
    $('roleInput').value = role;
    $('codeInput').value = code;
    $('returning').classList.add('hidden');
    $('firstTime').classList.remove('hidden');
    if (name) {
      join(role, code);
      return;
    }
    $('nameInput').focus();
    return;
  }

  if (name) {
    showReturning(name, known);
  } else {
    $('roomFieldLabel').classList.toggle('hidden', !!new URLSearchParams(location.search).get('room') || !!savedRoom());
  }
}

function joinError(msg) {
  $('joinError').textContent = msg || '';
}

async function join(role, code) {
  const name = ($('nameInput').value || localStorage.getItem('lc_name') || '').trim();
  const room = ($('roomInput').value || savedRoom() || 'main').trim().slice(0, 40);
  joinError('');
  if (!name) {
    joinError('Please enter your name.');
    $('nameInput').focus();
    return;
  }
  const typedCode = ($('joinCodeInput').value || '').trim();
  const joinCode = typedCode || savedJoinCode(room);
  state.name = name;
  state.roomName = room;
  if (role === 'host' || role === 'teacher') state.staffCode = code || '';
  $('joinBtn').disabled = true;
  $('quickJoinBtn').disabled = true;
  const { ok, data } = await api('/api/token', { name, room, code, role, joinCode });
  $('joinBtn').disabled = false;
  $('quickJoinBtn').disabled = false;
  if (!ok) {
    joinError(data.error || 'Could not join. Try again.');
    if (data.code === 'code_wrong' || data.code === 'code_required') {
      $('returning').classList.add('hidden');
      $('firstTime').classList.remove('hidden');
      $('nameInput').value = name;
      $('joinCodeInput').value = '';
      $('joinCodeInput').focus();
    }
    return;
  }
  localStorage.setItem('lc_name', name);
  localStorage.setItem('lc_room', room);
  if (role !== 'host' && role !== 'teacher' && joinCode) localStorage.setItem('lc_joincode_' + room, joinCode.toUpperCase());
  state.token = data.token;
  state.wsUrl = data.wsUrl;
  state.identity = data.identity;
  state.role = data.role;
  state.roomName = data.room;
  state.micAllowed = data.role !== 'student';

  await connect();
}

async function connect() {
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  state.room = room;

  room.on(RoomEvent.Connected, onConnected);
  room.on(RoomEvent.Disconnected, onDisconnected);
  room.on(RoomEvent.ConnectionStateChanged, (s) => {
    const dot = $('connDot');
    dot.className = 'dot ' + (s === ConnectionState.Connected ? 'on' : s === ConnectionState.Reconnecting ? '' : 'off');
  });
  room.on(RoomEvent.ParticipantConnected, (p) => {
    refresh();
    if (isStaff()) {
      if (state.question && !state.question.closed) sendQuestion(state.question);
      if (state.board.strokes.length) sendData({ type: 'board-sync', strokes: state.board.strokes });
    }
  });
  room.on(RoomEvent.ParticipantDisconnected, (p) => {
    state.hands.delete(p.identity);
    refresh();
  });
  room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
  room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
  room.on(RoomEvent.TrackMuted, refresh);
  room.on(RoomEvent.TrackUnmuted, refresh);
  room.on(RoomEvent.LocalTrackPublished, onLocalTrackPublished);
  room.on(RoomEvent.LocalTrackUnpublished, refresh);
  room.on(RoomEvent.ParticipantMetadataChanged, refresh);
  room.on(RoomEvent.ParticipantPermissionsChanged, onPermissionsChanged);
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
    state.speakers = speakers.map((s) => s.identity);
    paintSpeaking();
  });
  room.on(RoomEvent.DataReceived, onData);

  try {
    await room.connect(state.wsUrl, state.token, { autoSubscribe: true });
  } catch (e) {
    joinError('Could not connect to the class. Check your internet and try again.');
    return;
  }
}

async function onConnected() {
  $('join').classList.add('hidden');
  $('room').classList.remove('hidden');
  $('roomLabel').textContent = state.roomName;
  const badge = $('roleBadge');
  badge.textContent = state.role;
  badge.className = 'badge ' + state.role;
  $('muteAllBtn').classList.toggle('hidden', state.role !== 'host');
  $('camBtn').classList.toggle('hidden', state.role === 'student');
  $('shareBtn').classList.toggle('hidden', state.role === 'student');
  $('hostQuestionForm').classList.toggle('hidden', !isStaff());
  $('boardHint').textContent = isStaff()
    ? 'You can draw. Everyone in the class sees the board.'
    : 'The host and teachers draw here. You can watch.';
  $('board').classList.toggle('readonly', !isStaff());
  buildColors();
  setupBoard();

  if (isStaff()) {
    try {
      await state.room.localParticipant.setMicrophoneEnabled(true);
    } catch (e) {
      toast('Microphone not available. Check the browser permission.', true);
    }
    try {
      await state.room.localParticipant.setCameraEnabled(true);
    } catch (e) {
      /* no camera is fine */
    }
  }
  if (state.role === 'host') await syncClassCode();
  refresh();
  drawAll();
}

/* --------------------------- class code (host) --------------------------- */
const codeKey = () => 'lc_code_' + state.roomName;

function cleanCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

function renderCodeChip() {
  const chip = $('codeChip');
  if (state.role !== 'host') {
    chip.classList.add('hidden');
    return;
  }
  chip.classList.remove('hidden');
  chip.textContent = state.classCode ? `Code ${state.classCode}` : 'Code: off';
  chip.classList.toggle('chip-on', !!state.classCode);
}

async function pushRoomCode(code) {
  const { ok, data } = await api('/api/roomcode', {
    room: state.roomName,
    joinCode: code || '',
    hostCode: state.staffCode,
  });
  if (!ok) {
    toast(data.error || 'Could not save the class code', true);
    return false;
  }
  state.classCode = data.joinCode || null;
  if (state.classCode) localStorage.setItem(codeKey(), state.classCode);
  else localStorage.removeItem(codeKey());
  renderCodeChip();
  return true;
}

async function syncClassCode() {
  const local = cleanCode(localStorage.getItem(codeKey()) || '');
  if (local) {
    await pushRoomCode(local); // re-apply this room's code for the new session
    return;
  }
  try {
    const url = `/api/roomcode?room=${encodeURIComponent(state.roomName)}&hostCode=${encodeURIComponent(state.staffCode)}`;
    const res = await fetch(url);
    const d = await res.json().catch(() => ({}));
    state.classCode = d.joinCode ? cleanCode(d.joinCode) : null;
    if (state.classCode) localStorage.setItem(codeKey(), state.classCode);
  } catch (_) {}
  renderCodeChip();
}

function openCodeModal() {
  if (state.role !== 'host') return;
  $('codeModalInput').value = state.classCode || '';
  $('codeMsg').textContent = '';
  $('codeModal').classList.remove('hidden');
}

function closeCodeModal() {
  $('codeModal').classList.add('hidden');
}

function randomCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += a[Math.floor(Math.random() * a.length)];
  return out;
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(label + ' copied');
  } catch (e) {
    toast('Copy did not work — select and copy it by hand', true);
  }
}

function onDisconnected() {
  $('room').classList.add('hidden');
  $('join').classList.remove('hidden');
  joinError('You left the class.');
  state.tiles.clear();
  $('grid').innerHTML = '';
}

/* ------------------------------- tracks ------------------------------- */
function tileFor(participant) {
  let tile = state.tiles.get(participant.identity);
  if (tile) return tile;
  const el = document.createElement('div');
  el.className = 'tile';
  el.dataset.identity = participant.identity;
  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  const audio = document.createElement('audio');
  audio.autoplay = true;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = initial(participant.name || participant.identity);
  const hand = document.createElement('div');
  hand.className = 'hand hidden';
  hand.innerHTML = icon('hand');
  hand.style.color = '#fcd34d';
  const self = document.createElement('div');
  self.className = 'self';
  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.innerHTML = '<span class="nm"></span><span class="role"></span><span class="mic"></span>';
  el.append(video, audio, avatar, hand, self, tag);
  $('grid').appendChild(el);
  tile = { el, video, audio, avatar, hand, self, tag };
  state.tiles.set(participant.identity, tile);
  return tile;
}

function onTrackSubscribed(track, pub, participant) {
  const tile = tileFor(participant);
  if (track.kind === Track.Kind.Video && pub.source === Track.Source.ScreenShare) {
    state.screen = { identity: participant.identity, track, pub };
    tile.el.classList.add('stage-share');
    track.attach(tile.video);
    tile.el.classList.add('has-video');
    tile.video.style.objectFit = 'contain';
  } else if (track.kind === Track.Kind.Video) {
    track.attach(tile.video);
    tile.el.classList.add('has-video');
  } else if (track.kind === Track.Kind.Audio) {
    track.attach(tile.audio);
  }
  refresh();
}

function onTrackUnsubscribed(track, pub, participant) {
  track.detach();
  const tile = state.tiles.get(participant.identity);
  if (tile) {
    if (pub.source === Track.Source.ScreenShare) {
      tile.el.classList.remove('stage-share');
      tile.video.style.objectFit = 'cover';
      if (state.screen && state.screen.identity === participant.identity) state.screen = null;
    }
    if (track.kind === Track.Kind.Video) tile.el.classList.remove('has-video');
  }
  refresh();
}

function onLocalTrackPublished(pub) {
  const me = state.room.localParticipant;
  const tile = tileFor(me);
  if (pub.track && pub.track.kind === Track.Kind.Video && pub.source === Track.Source.ScreenShare) {
    state.screen = { identity: me.identity, track: pub.track, pub };
    pub.track.attach(tile.video);
    tile.el.classList.add('stage-share', 'has-video');
    tile.video.style.objectFit = 'contain';
  } else if (pub.track && pub.track.kind === Track.Kind.Video) {
    pub.track.attach(tile.video);
    tile.el.classList.add('has-video');
    tile.video.style.transform = 'scaleX(-1)';
  }
  refresh();
}

/* ------------------------------- render ------------------------------- */
function participants() {
  if (!state.room) return [];
  return [state.room.localParticipant, ...state.room.remoteParticipants.values()];
}

function roleOf(p) {
  try {
    return JSON.parse(p.metadata || '{}').role || 'student';
  } catch (_) {
    return 'student';
  }
}

function micState(p) {
  const pub = p.getTrackPublication(Track.Source.Microphone);
  if (!pub) return 'off';
  return pub.isMuted ? 'muted' : 'live';
}

function refresh() {
  if (!state.room) return;
  const list = participants();
  $('countLabel').textContent = `${list.length} ${list.length === 1 ? 'person' : 'people'}`;
  $('peopleCount').textContent = `(${list.length})`;
  $('stageEmpty').classList.toggle('hidden', list.length > 1);

  layoutGrid(list.length);
  // tiles
  for (const p of list) {
    const tile = tileFor(p);
    tile.tag.querySelector('.nm').textContent = p.name || p.identity;
    const r = roleOf(p);
    tile.tag.querySelector('.role').textContent = r === 'student' ? '' : r;
    const ms = micState(p);
    tile.tag.querySelector('.mic').innerHTML = ms === 'live' ? icon('mic') : ms === 'muted' ? icon('micOff') : '';
    tile.tag.querySelector('.mic').style.color = ms === 'live' ? '#86efac' : '#fca5a5';
    tile.self.textContent = p.identity === state.identity ? 'you' : '';
    tile.hand.classList.toggle('hidden', !state.hands.has(p.identity));
    tile.el.classList.toggle('speaking', state.speakers.includes(p.identity));
  }
  for (const [id, tile] of state.tiles) {
    if (!list.find((p) => p.identity === id)) {
      tile.el.remove();
      state.tiles.delete(id);
    }
  }

  // people list
  const people = $('people');
  people.innerHTML = '';
  for (const p of list) {
    const r = roleOf(p);
    const ms = micState(p);
    const canPublish = p.permissions ? p.permissions.canPublish : r !== 'student';
    const row = document.createElement('div');
    row.className = 'person' + (state.hands.has(p.identity) ? ' hand-up' : '');
    row.innerHTML = `
      <div class="prow">
        <span style="color:${ms === 'live' ? '#86efac' : ms === 'muted' ? '#fca5a5' : '#5b6785'}">${ms === 'live' ? icon('mic') : ms === 'muted' ? icon('micOff') : icon('speaker')}</span>
        <span class="nm">${esc(p.name || p.identity)}${p.identity === state.identity ? ' (you)' : ''}</span>
        ${state.hands.has(p.identity) ? `<span style="color:#fcd34d">${icon('hand')}</span>` : ''}
        <span class="role">${r === 'student' ? '' : r}</span>
      </div>`;
    if (p.identity !== state.identity && isStaff()) {
      const acts = document.createElement('div');
      acts.className = 'pactions';
      if (r !== 'host' || state.role === 'host') {
        const allowBtn = document.createElement('button');
        allowBtn.className = 'mini good';
        allowBtn.textContent = canPublish ? 'Unmute' : 'Allow mic';
        allowBtn.disabled = !(state.role === 'host' || r === 'student');
        allowBtn.onclick = async () => {
          const out = await control('allow', p.identity);
          if (out) toast(`${canPublish ? 'Unmuted' : 'Allowed mic for'} ${p.name || 'student'}`);
        };
        const muteBtn = document.createElement('button');
        muteBtn.className = 'mini danger';
        muteBtn.textContent = 'Mute';
        muteBtn.disabled = !(state.role === 'host' || r === 'student');
        muteBtn.onclick = async () => {
          const out = await control('mute', p.identity);
          if (out) toast(`Muted ${p.name || 'student'}`);
        };
        acts.append(allowBtn, muteBtn);
      }
      if (state.role === 'host' && r !== 'host') {
        const prom = document.createElement('button');
        prom.className = 'mini';
        prom.textContent = r === 'teacher' ? 'Make student' : 'Make teacher';
        prom.onclick = async () => {
          const out = await control(r === 'teacher' ? 'demote' : 'promote', p.identity);
          if (out) toast(`${p.name || 'Participant'} is now ${out.target.role}`);
        };
        acts.append(prom);
      }
      if (acts.children.length) row.appendChild(acts);
    }
    people.appendChild(row);
  }

  paintSpeaking();
  renderControls();
  renderStatus();
  renderQuestion();
}

function layoutGrid(n) {
  let cols = n <= 1 ? 1 : n === 2 ? 2 : n === 3 ? 3 : n === 4 ? 2 : n <= 6 ? 3 : n === 9 ? 3 : 4;
  if (window.matchMedia('(max-width: 560px)').matches) cols = n <= 2 ? 1 : 2;
  $('grid').style.setProperty('--cols', String(cols));

}

function paintSpeaking() {
  for (const [id, tile] of state.tiles) tile.el.classList.toggle('speaking', state.speakers.includes(id));
  const names = state.speakers
    .map((id) => {
      const p = participants().find((x) => x.identity === id);
      return p ? p.name || p.identity : null;
    })
    .filter(Boolean);
  $('speakingLabel').innerHTML = names.length
    ? `<span style="display:inline-flex;gap:6px;align-items:center;color:#86efac">${icon('speaker')} ${esc(names.slice(0, 2).join(', '))}</span>`
    : '';
}

function renderStatus() {
  const bar = $('statusLine');
  if (state.role !== 'student' || !state.room) {
    bar.classList.add('hidden');
    return;
  }
  const pub = state.room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const live = pub && !pub.isMuted;
  let en = '';
  let ar = '';
  let kind = 'wait';
  if (!state.micAllowed) {
    if (state.wasAllowed) {
      en = 'The teacher muted you';
      ar = 'المايك مقفول';
      kind = 'wait';
    } else if (state.handUp) {
      en = 'Hand raised — waiting for the teacher';
      ar = 'مستني المدرس يفتحلك المايك';
      kind = 'wait';
    } else {
      en = 'Waiting for the teacher to allow your mic';
      ar = 'مستني المدرس يفتحلك المايك';
      kind = 'wait';
    }
  } else if (live) {
    en = 'You can talk now';
    ar = 'المايك مفتوح، اتكلم عادي';
    kind = 'live';
  } else {
    en = 'You can talk now — tap the mic to speak';
    ar = 'المايك مفتوح، اتكلم عادي';
    kind = 'ok';
  }
  $('statusEn').textContent = en;
  $('statusAr').textContent = ar;
  bar.className = 'statusbar ' + kind;
}

function renderControls() {
  if (!state.room) return;
  const me = state.room.localParticipant;
  const micPub = me.getTrackPublication(Track.Source.Microphone);
  const micOn = micPub && !micPub.isMuted;
  const micBtn = $('micBtn');
  micBtn.className = 'ctl ' + (micOn ? 'on' : 'off');
  const locked = !state.micAllowed && state.role === 'student';
  micBtn.querySelector('.lbl').textContent = locked ? 'Mic locked' : micOn ? 'Mute' : 'Unmute';
  micBtn.querySelector('.k').innerHTML = locked ? icon('lock') : micOn ? icon('mic') : icon('micOff');

  const camPub = me.getTrackPublication(Track.Source.Camera);
  const camOn = camPub && !camPub.isMuted;
  $('camBtn').className = 'ctl ' + (camOn ? 'on' : 'off') + (state.role === 'student' ? ' hidden' : '');
  $('camBtn').querySelector('.lbl').textContent = camOn ? 'Camera off' : 'Camera';
  $('camBtn').querySelector('.k').innerHTML = camOn ? icon('cam') : icon('camOff');

  $('handBtn').className = 'ctl ' + (state.handUp ? 'on' : '');
  $('handBtn').querySelector('.lbl').textContent = state.handUp ? 'Hand raised' : 'Raise hand';
  $('handBtn').querySelector('.k').innerHTML = icon('hand');
  $('shareBtn').querySelector('.k').innerHTML = icon('screen');
  $('muteAllBtn').querySelector('.k').innerHTML = icon('muteAll');
  $('leaveBtn').querySelector('.k').innerHTML = icon('power');
}

/* ------------------------------- data channel ------------------------------- */
function sendData(obj) {
  if (!state.room) return;
  const payload = new TextEncoder().encode(JSON.stringify(obj));
  state.room.localParticipant.publishData(payload, { reliable: true, topic: 'app' }).catch(() => {});
}

function onData(payload, participant, kind, topic) {
  let msg;
  try {
    msg = JSON.parse(new TextDecoder().decode(payload));
  } catch (_) {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  const from = participant ? participant.name || participant.identity : '';

  switch (msg.type) {
    case 'hand': {
      if (msg.up) state.hands.add(participant.identity);
      else state.hands.delete(participant.identity);
      if (isStaff() && msg.up) toast(`${from} raised a hand`);
      refresh();
      break;
    }
    case 'question': {
      state.question = { qid: msg.qid, text: msg.text, options: msg.options || [], closed: false };
      state.myAnswer = null;
      if (!state.answers[msg.qid]) state.answers[msg.qid] = { counts: {}, free: [] };
      renderQuestion();
      if (!isStaff()) {
        toast('The teacher asked a question');
        switchTab('question');
      }
      break;
    }
    case 'answer': {
      const a = state.answers[msg.qid] || (state.answers[msg.qid] = { counts: {}, free: [] });
      if (msg.choice) a.counts[msg.choice] = (a.counts[msg.choice] || 0) + 1;
      else if (msg.text) a.free.push({ name: msg.name || from, text: msg.text });
      if (isStaff()) renderQuestion();
      break;
    }
    case 'question-close': {
      if (state.question && state.question.qid === msg.qid) state.question.closed = true;
      renderQuestion();
      break;
    }
    case 'board-stroke': {
      state.board.strokes.push(msg.stroke);
      drawStroke(msg.stroke);
      break;
    }
    case 'board-sync': {
      state.board.strokes = msg.strokes || [];
      drawAll();
      break;
    }
    case 'board-clear': {
      state.board.strokes = [];
      drawAll();
      break;
    }
  }
}

/* ------------------------------- controls ------------------------------- */
async function control(action, target) {
  const { ok, data } = await api('/api/control', { action, target, room: state.roomName }, true);
  if (!ok) {
    toast(data.error || 'Not allowed', true);
    return null;
  }
  return data;
}

function onPermissionsChanged(prev, participant) {
  const mine = !participant || participant.identity === state.identity;
  if (mine && state.room && state.role === 'student') {
    const canPublish = state.room.localParticipant.permissions
      ? state.room.localParticipant.permissions.canPublish
      : false;
    if (canPublish && !state.micAllowed) {
      state.micAllowed = true;
      state.wasAllowed = true;
      state.room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
      toast('The host allowed you to speak');
    } else if (!canPublish && state.micAllowed) {
      state.micAllowed = false;
      toast('The host muted you', true);
    }
  }
  refresh();
}

async function toggleMic() {
  const me = state.room.localParticipant;
  if (state.role === 'student' && !state.micAllowed) {
    toast('Your mic is locked. Raise your hand so the host can let you speak.', true);
    return;
  }
  const pub = me.getTrackPublication(Track.Source.Microphone);
  const on = pub && !pub.isMuted;
  try {
    await me.setMicrophoneEnabled(!on);
  } catch (e) {
    toast('Could not use the microphone.', true);
  }
  renderControls();
}

async function toggleCam() {
  const me = state.room.localParticipant;
  const pub = me.getTrackPublication(Track.Source.Camera);
  const on = pub && !pub.isMuted;
  try {
    await me.setCameraEnabled(!on);
  } catch (e) {
    toast('Could not use the camera.', true);
  }
  renderControls();
}

async function toggleShare() {
  const me = state.room.localParticipant;
  const on = !!me.getTrackPublication(Track.Source.ScreenShare);
  try {
    await me.setScreenShareEnabled(!on);
  } catch (e) {
    /* user cancelled the picker */
  }
  refresh();
}

function toggleHand() {
  state.handUp = !state.handUp;
  sendData({ type: 'hand', up: state.handUp });
  if (state.handUp) state.hands.add(state.identity);
  else state.hands.delete(state.identity);
  toast(state.handUp ? 'Hand raised' : 'Hand lowered');
  refresh();
}

async function muteAll() {
  const out = await control('muteAll', '');
  if (out) toast(`Muted ${out.affected.length} ${out.affected.length === 1 ? 'person' : 'people'}`);
}

function leave() {
  if (state.room) state.room.disconnect();
}

/* ------------------------------- whiteboard ------------------------------- */
const canvas = () => $('board');

function setupBoard() {
  const c = canvas();
  const resize = () => {
    const rect = c.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.floor(rect.width * dpr));
    c.height = Math.max(1, Math.floor(rect.height * dpr));
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    drawAll();
  };
  new ResizeObserver(resize).observe(c.parentElement);
  resize();

  let drawing = false;
  c.addEventListener('pointerdown', (e) => {
    if (!isStaff()) return;
    drawing = true;
    c.setPointerCapture(e.pointerId);
    const p = norm(e);
    state.board.drawing = { color: state.board.color, width: state.board.width, points: [p] };
    drawStroke(state.board.drawing);
  });
  c.addEventListener('pointermove', (e) => {
    if (!drawing || !state.board.drawing) return;
    const p = norm(e);
    const pts = state.board.drawing.points;
    const last = pts[pts.length - 1];
    pts.push(p);
    const ctx = c.getContext('2d');
    ctx.strokeStyle = state.board.drawing.color;
    ctx.lineWidth = state.board.drawing.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(last[0] * c.clientWidth, last[1] * c.clientHeight);
    ctx.lineTo(p[0] * c.clientWidth, p[1] * c.clientHeight);
    ctx.stroke();
  });
  const end = () => {
    if (!drawing) return;
    drawing = false;
    const stroke = state.board.drawing;
    state.board.drawing = null;
    if (stroke && stroke.points.length > 1) {
      state.board.strokes.push(stroke);
      sendData({ type: 'board-stroke', stroke });
    }
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  c.addEventListener('pointerleave', end);
}

function norm(e) {
  const c = canvas();
  const rect = c.getBoundingClientRect();
  return [
    Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
  ];
}

function drawStroke(stroke) {
  const c = canvas();
  const ctx = c.getContext('2d');
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const pts = stroke.points;
  if (!pts.length) return;
  ctx.moveTo(pts[0][0] * c.clientWidth, pts[0][1] * c.clientHeight);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * c.clientWidth, pts[i][1] * c.clientHeight);
  if (pts.length === 1) ctx.lineTo(pts[0][0] * c.clientWidth + 0.1, pts[0][1] * c.clientHeight + 0.1);
  ctx.stroke();
}

function drawAll() {
  const c = canvas();
  c.getContext('2d').clearRect(0, 0, c.clientWidth, c.clientHeight);
  for (const s of state.board.strokes) drawStroke(s);
}

function buildColors() {
  const box = $('colors');
  box.innerHTML = '';
  COLORS.forEach((col) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (col === state.board.color ? ' active' : '');
    b.style.background = col;
    b.onclick = () => {
      state.board.color = col;
      state.board.width = 4;
      buildColors();
    };
    box.appendChild(b);
  });
}

/* ------------------------------- questions ------------------------------- */
function askQuestion() {
  const text = $('qText').value.trim();
  if (!text) {
    toast('Type the question first.', true);
    return;
  }
  const options = $('qOpts').value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);
  const q = { qid: Date.now().toString(36), text, options, closed: false };
  state.question = q;
  state.answers[q.qid] = { counts: {}, free: [] };
  sendQuestion(q);
  $('qText').value = '';
  $('qOpts').value = '';
  renderQuestion();
  toast('Question is showing for the class');
}

function sendQuestion(q) {
  sendData({ type: 'question', qid: q.qid, text: q.text, options: q.options });
}

function closeQuestion() {
  if (!state.question) return;
  state.question.closed = true;
  sendData({ type: 'question-close', qid: state.question.qid });
  renderQuestion();
}

function answerQuestion(choice, text) {
  if (!state.question) return;
  state.myAnswer = choice || text;
  sendData({
    type: 'answer',
    qid: state.question.qid,
    choice: choice || '',
    text: text || '',
    name: state.name,
  });
  renderQuestion();
  toast('Answer sent');
}

function renderQuestion() {
  const q = state.question;
  const hostResults = $('hostQuestionResults');
  const studentBar = $('studentQuestion');
  const studentPanel = $('studentQuestion2');
  const idle = $('questionIdle');

  const resultsHtml = (qid) => {
    const a = state.answers[qid] || { counts: {}, free: [] };
    const total = Object.values(a.counts).reduce((x, y) => x + y, 0);
    let html = '';
    if (q && q.options.length) {
      html += q.options
        .map((o) => {
          const n = a.counts[o] || 0;
          const pct = total ? Math.round((n / total) * 100) : 0;
          return `<div class="result"><div class="lbl"><span>${esc(o)}</span><span>${n} (${pct}%)</span></div>
            <div class="bar"><i style="width:${pct}%"></i></div></div>`;
        })
        .join('');
    }
    if (a.free.length) {
      html += `<div class="answers">${a.free.map((f) => `<div><b>${esc(f.name)}:</b> ${esc(f.text)}</div>`).join('')}</div>`;
    }
    return html || '<div class="qmeta">No answers yet.</div>';
  };

  if (!q) {
    hostResults.classList.add('hidden');
    studentBar.classList.add('hidden');
    studentPanel.classList.add('hidden');
    idle.classList.remove('hidden');
    idle.textContent = isStaff() ? 'Ask a question above. It shows on every student screen.' : 'No question is showing right now.';
    return;
  }
  idle.classList.add('hidden');

  if (isStaff()) {
    hostResults.classList.remove('hidden');
    hostResults.innerHTML = `
      <h4>${esc(q.text)} ${q.closed ? '<span class="badge">closed</span>' : ''}</h4>
      ${resultsHtml(q.qid)}
      ${q.closed ? '' : '<button class="secondary" id="closeQ">Close question</button>'}`;
    const cb = $('closeQ');
    if (cb) cb.onclick = closeQuestion;
    studentBar.classList.add('hidden');
    studentPanel.classList.add('hidden');
    return;
  }

  // student view
  hostResults.classList.add('hidden');
  const html = `
    <h4>${esc(q.text)}</h4>
    ${q.closed ? '<div class="qmeta">This question is closed.</div>' : ''}
    ${
      state.myAnswer
        ? `<div class="qmeta">Your answer: <b>${esc(state.myAnswer)}</b></div>`
        : q.closed
        ? ''
        : q.options.length
        ? `<div class="opts">${q.options
            .map((o) => `<button class="opt" data-o="${esc(o)}">${esc(o)}</button>`)
            .join('')}</div>`
        : `<div class="opts"><input id="freeAnswer" placeholder="Type your answer" maxlength="200">
           <button class="mini good" id="sendFree">Send</button></div>`
    }`;
  for (const el of [studentBar, studentPanel]) {
    el.classList.remove('hidden');
    el.innerHTML = html;
    el.querySelectorAll('.opt').forEach((b) => {
      b.onclick = () => answerQuestion(b.dataset.o, '');
    });
    const send = el.querySelector('#sendFree');
    if (send) {
      send.onclick = () => {
        const v = el.querySelector('#freeAnswer').value.trim();
        if (v) answerQuestion('', v);
      };
    }
  }
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  ['stage', 'board', 'question'].forEach((n) => {
    $('tab-' + n).classList.toggle('hidden', n !== name);
  });
  if (name === 'board') requestAnimationFrame(drawAll);
}

/* ------------------------------- wiring ------------------------------- */
$('joinBtn').onclick = () => join(null, '');
$('quickJoinBtn').onclick = () => join(null, '');
$('changeNameBtn').onclick = () => {
  showFirstTime();
  $('nameInput').value = localStorage.getItem('lc_name') || '';
};
$('codeChip').onclick = openCodeModal;
$('codeClose').onclick = closeCodeModal;
$('codeGen').onclick = () => {
  $('codeModalInput').value = randomCode();
};
$('codeCopy').onclick = () => {
  const v = cleanCode($('codeModalInput').value) || state.classCode;
  if (v) copyText(v, 'Code');
};
$('codeCopyLink').onclick = () => {
  const base = location.origin + location.pathname + '?room=' + encodeURIComponent(state.roomName);
  copyText(base, 'Student link');
};
$('codeSave').onclick = async () => {
  const v = cleanCode($('codeModalInput').value);
  if (v && v.length < 3) {
    $('codeMsg').textContent = 'Use at least 3 letters or numbers.';
    return;
  }
  const ok = await pushRoomCode(v);
  if (ok) {
    closeCodeModal();
    toast(v ? `Class code is now ${v}` : 'Class code turned off');
  }
};
$('codeOff').onclick = async () => {
  $('codeModalInput').value = '';
  const ok = await pushRoomCode('');
  if (ok) {
    closeCodeModal();
    toast('Class code turned off — anyone with the link can join');
  }
};
$('codeModalInput').addEventListener('input', (e) => {
  e.target.value = cleanCode(e.target.value);
});
$('staffToggle').onclick = () => $('staffBox').classList.toggle('hidden');
$('staffJoinBtn').onclick = () => join($('roleInput').value, $('codeInput').value);
$('codeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('staffJoinBtn').click();
});
$('nameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('joinBtn').click();
});
$('micBtn').onclick = toggleMic;
$('camBtn').onclick = toggleCam;
$('shareBtn').onclick = toggleShare;
$('handBtn').onclick = toggleHand;
$('muteAllBtn').onclick = muteAll;
$('leaveBtn').onclick = leave;
$('askBtn').onclick = askQuestion;
$('eraserBtn').onclick = () => {
  state.board.color = '#ffffff';
  state.board.width = 16;
  toast('Eraser on');
};
$('undoBtn').onclick = () => {
  state.board.strokes.pop();
  drawAll();
  sendData({ type: 'board-sync', strokes: state.board.strokes });
};
$('clearBtn').onclick = () => {
  state.board.strokes = [];
  drawAll();
  sendData({ type: 'board-clear' });
};
document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => switchTab(t.dataset.tab);
});
window.addEventListener('resize', () => {
  if (state.room) refresh();
});
window.addEventListener('beforeunload', () => {
  if (state.room) state.room.disconnect();
});

initJoin();
