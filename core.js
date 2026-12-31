'use strict';
// Shared core: token minting + server-side role enforcement.
// Used by server.js (local / any Node host) and by api/*.js (Vercel functions).

const crypto = require('crypto');
const {
  AccessToken,
  RoomServiceClient,
  TokenVerifier,
  TrackSource,
  ParticipantPermission,
} = require('livekit-server-sdk');

const ROLES = ['host', 'teacher', 'student'];
const ALL_SOURCES = [
  TrackSource.CAMERA,
  TrackSource.MICROPHONE,
  TrackSource.SCREEN_SHARE,
  TrackSource.SCREEN_SHARE_AUDIO,
];
const MIC_ONLY = [TrackSource.MICROPHONE];

function config() {
  const url = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const hostCode = (process.env.HOST_CODE || '').trim();
  const teacherCode = (process.env.TEACHER_CODE || '').trim();
  if (!url || !apiKey || !apiSecret) throw new Error('Server not configured: missing LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET');
  if (!hostCode || !teacherCode) throw new Error('Server not configured: missing HOST_CODE / TEACHER_CODE');
  if (hostCode === teacherCode) throw new Error('HOST_CODE and TEACHER_CODE must be different');
  return {
    url,
    apiKey,
    apiSecret,
    hostCode,
    teacherCode,
    // wss:// -> https:// for the server API
    httpUrl: url.replace(/^ws/, 'http').replace(/\/+$/, ''),
  };
}

let _svc = null;
function roomService(c) {
  if (!_svc) _svc = new RoomServiceClient(c.httpUrl, c.apiKey, c.apiSecret);
  return _svc;
}

function safeRoom(room) {
  const r = String(room || '').trim();
  return /^[A-Za-z0-9_-]{1,40}$/.test(r) ? r : null;
}

function safeName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return n || null;
}

function roleFromCode(code, c, requested) {
  const given = String(code || '').trim();
  if (given && given === c.hostCode) return 'host';
  if (given && given === c.teacherCode) return 'teacher';
  if (requested === 'host' || requested === 'teacher') return null; // asked for a staff role, wrong/no code
  return 'student';
}

function parseMeta(metadata) {
  try {
    const m = JSON.parse(metadata || '{}');
    return m && typeof m === 'object' ? m : {};
  } catch (_) {
    return {};
  }
}

function normalizeCode(v) {
  return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// The class code lives on the LiveKit room's metadata, so the token endpoint
// (which runs on a stateless serverless function) can read it at join time.
async function readRoomCode(c, room) {
  const svc = roomService(c);
  try {
    const rooms = await svc.listRooms([room]);
    if (!rooms || !rooms.length) return null;
    const meta = parseMeta(rooms[0].metadata);
    return meta.joinCode ? normalizeCode(meta.joinCode) : null;
  } catch (e) {
    return null;
  }
}

async function setRoomCode(body, req, c) {
  const room = safeRoom(body.room);
  if (!room) return { status: 400, json: { error: 'Invalid room name.' } };

  // Only the host may change it: either the host passcode, or a live host token.
  let allowed = String(body.hostCode || '').trim() === c.hostCode;
  if (!allowed && req && req.headers && req.headers.authorization) {
    const ctx = await callerContext(req, c);
    if (!ctx.error && ctx.role === 'host') allowed = true;
  }
  if (!allowed) return { status: 401, json: { error: 'Only the host can change the class code.' } };

  const raw = normalizeCode(body.joinCode);
  if (raw && !/^[A-Z0-9]{3,10}$/.test(raw)) {
    return { status: 400, json: { error: 'Use 3 to 10 letters or numbers.' } };
  }
  const code = raw || null;
  const metadata = JSON.stringify({ joinCode: code });
  const svc = roomService(c);
  const rooms = await svc.listRooms([room]).catch(() => []);
  if (rooms && rooms.length) {
    await svc.updateRoomMetadata(room, metadata);
  } else {
    try {
      await svc.createRoom({ name: room, emptyTimeout: 86400, metadata });
    } catch (e) {
      await svc.createRoom({ name: room, emptyTimeout: 3600, metadata });
    }
  }
  return { status: 200, json: { ok: true, room, joinCode: code } };
}

function grantsFor(role, room) {
  const base = {
    roomJoin: true,
    room,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
    roomAdmin: false,
    hidden: false,
  };
  if (role === 'student') {
    // Students cannot publish anything until the host (or a teacher) allows their mic.
    return { ...base, canPublish: false };
  }
  return { ...base, canPublish: true, canPublishSources: ALL_SOURCES };
}

async function mintToken({ name, room, code, joinCode, role: requested }, c) {
  const cleanRoom = safeRoom(room);
  if (!cleanRoom) return { status: 400, json: { error: 'Invalid room name. Use letters, numbers, - or _ (max 40).' } };
  const cleanName = safeName(name);
  if (!cleanName) return { status: 400, json: { error: 'Please enter your name.' } };

  const role = roleFromCode(code, c, requested);
  if (!role) return { status: 403, json: { error: 'Wrong passcode.' } };

  if (role === 'student') {
    const needed = await readRoomCode(c, cleanRoom);
    if (needed) {
      const given = normalizeCode(joinCode);
      if (!given) {
        return {
          status: 403,
          json: { error: 'This class needs a class code. Ask your teacher for it.', code: 'code_required' },
        };
      }
      if (given !== needed) {
        return {
          status: 403,
          json: { error: 'Wrong class code. Check it with your teacher.', code: 'code_wrong' },
        };
      }
    }
  }

  const identity = `${role}-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ role, name: cleanName });

  const at = new AccessToken(c.apiKey, c.apiSecret, {
    identity,
    name: cleanName,
    ttl: '8h',
    metadata,
  });
  at.addGrant(grantsFor(role, cleanRoom));
  const token = await at.toJwt();

  return {
    status: 200,
    json: { token, wsUrl: c.url, identity, role, name: cleanName, room: cleanRoom },
  };
}

function permissionFor(role, micAllowed) {
  if (role === 'student' && !micAllowed) {
    return new ParticipantPermission({
      canSubscribe: true,
      canPublish: false,
      canPublishData: true,
      canPublishSources: [],
      hidden: false,
      recorder: false,
    });
  }
  return new ParticipantPermission({
    canSubscribe: true,
    canPublish: true,
    canPublishData: true,
    canPublishSources: role === 'student' ? MIC_ONLY : ALL_SOURCES,
    hidden: false,
    recorder: false,
  });
}

async function muteTracks(svc, room, participant) {
  const tracks = participant.tracks || [];
  for (const t of tracks) {
    const isAudio = t.type === 0 || t.source === TrackSource.MICROPHONE || t.source === TrackSource.SCREEN_SHARE_AUDIO;
    if (isAudio && !t.muted) {
      try {
        await svc.mutePublishedTrack(room, participant.identity, t.sid, true);
      } catch (e) {
        // participant may have left mid-loop; ignore
      }
    }
  }
}

async function callerContext(req, c) {
  const auth = String(req.headers.authorization || '');
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return { error: { status: 401, json: { error: 'Missing token.' } } };

  let claims;
  try {
    claims = await new TokenVerifier(c.apiKey, c.apiSecret).verify(token);
  } catch (e) {
    return { error: { status: 401, json: { error: 'Invalid token.' } } };
  }
  const identity = claims.sub || claims.identity;
  const room = claims.video && claims.video.room;
  if (!identity || !room) return { error: { status: 401, json: { error: 'Invalid token claims.' } } };

  const svc = roomService(c);
  let me;
  try {
    me = await svc.getParticipant(room, identity);
  } catch (e) {
    return { error: { status: 403, json: { error: 'You are not in this room.' } } };
  }
  const role = parseMeta(me.metadata).role;
  if (!ROLES.includes(role)) return { error: { status: 403, json: { error: 'Unknown role.' } } };
  return { svc, room, identity, role, me };
}

// A teacher may act on students only. The host may act on anyone except the host role itself.
function canActOn(callerRole, targetRole) {
  if (callerRole === 'host') return targetRole !== 'host';
  if (callerRole === 'teacher') return targetRole === 'student';
  return false;
}

async function control(body, req, c) {
  const ctx = await callerContext(req, c);
  if (ctx.error) return ctx.error;
  const { svc, room, identity, role } = ctx;

  const action = String(body.action || '');
  const targetIdentity = String(body.target || '');

  if (body.room && safeRoom(body.room) !== room) {
    return { status: 403, json: { error: 'Token is for a different room.' } };
  }

  if (action === 'muteAll') {
    if (role !== 'host') return { status: 403, json: { error: 'Only the host can mute everyone.' } };
    const parts = await svc.listParticipants(room);
    const affected = [];
    for (const p of parts) {
      if (p.identity === identity) continue;
      const tRole = parseMeta(p.metadata).role || 'student';
      await muteTracks(svc, room, p);
      if (tRole !== 'host') {
        try {
          await svc.updateParticipant(room, p.identity, { permission: permissionFor('student', false) });
        } catch (e) {}
      }
      affected.push({ identity: p.identity, name: parseMeta(p.metadata).name || p.name || '', role: tRole });
    }
    return { status: 200, json: { ok: true, action, affected } };
  }

  if (!targetIdentity) return { status: 400, json: { error: 'Missing target.' } };

  let target;
  try {
    target = await svc.getParticipant(room, targetIdentity);
  } catch (e) {
    return { status: 404, json: { error: 'That person is no longer in the room.' } };
  }
  const tMeta = parseMeta(target.metadata);
  const targetRole = tMeta.role || 'student';
  const targetName = tMeta.name || target.name || '';

  if (!canActOn(role, targetRole)) {
    return {
      status: 403,
      json: {
        error:
          role === 'teacher'
            ? 'Teachers can only mute students, not the host or other teachers.'
            : 'Students cannot control other people\'s microphones.',
        callerRole: role,
        targetRole,
      },
    };
  }

  if (action === 'mute') {
    await muteTracks(svc, room, target);
    if (targetRole === 'student') {
      await svc.updateParticipant(room, targetIdentity, { permission: permissionFor('student', false) });
    }
    return { status: 200, json: { ok: true, action, target: { identity: targetIdentity, name: targetName, role: targetRole } } };
  }

  if (action === 'allow') {
    await svc.updateParticipant(room, targetIdentity, {
      permission: permissionFor(targetRole === 'student' ? 'student' : targetRole, true),
    });
    return { status: 200, json: { ok: true, action, target: { identity: targetIdentity, name: targetName, role: targetRole } } };
  }

  if (action === 'promote' || action === 'demote') {
    if (role !== 'host') return { status: 403, json: { error: 'Only the host can change roles.' } };
    if (targetRole === 'host') return { status: 403, json: { error: 'The host role cannot be changed.' } };
    const newRole = action === 'promote' ? 'teacher' : 'student';
    await svc.updateParticipant(room, targetIdentity, {
      metadata: JSON.stringify({ role: newRole, name: targetName }),
      permission: permissionFor(newRole, newRole !== 'student'),
    });
    if (newRole === 'student') await muteTracks(svc, room, target);
    return { status: 200, json: { ok: true, action, target: { identity: targetIdentity, name: targetName, role: newRole } } };
  }

  return { status: 400, json: { error: 'Unknown action.' } };
}

module.exports = { config, mintToken, control, safeRoom, setRoomCode, readRoomCode };
