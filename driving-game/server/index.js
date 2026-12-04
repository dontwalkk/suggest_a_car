import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import {
  getPlayerByToken,
  createGuestPlayer,
  registerPlayer,
  loginPlayer,
  buyVehicle,
  selectVehicle,
  updateVehicleCustomization,
  grantReward,
  getLeaderboards,
  getCatalogSummary
} from './db.js';
import { RoomManager } from './rooms.js';
import { WORLD_EVENTS } from '../shared/catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: '*' }
});

app.use(express.json());

// Static client, shared catalog, and local Three.js vendor modules (no CDN required)
const CARSUGGEST_DIST = path.resolve(ROOT_DIR, '..', 'dist');
app.use('/game', express.static(path.join(ROOT_DIR, 'public')));
app.use('/shared', express.static(path.join(ROOT_DIR, 'shared')));
app.use('/models', express.static(path.join(ROOT_DIR, 'public/models')));
app.use('/vendor/three', express.static(path.join(ROOT_DIR, 'node_modules/three')));
app.use('/vendor/rapier', express.static(path.join(ROOT_DIR, 'node_modules/@dimforge/rapier3d-compat/dist')));
if (fs.existsSync(path.join(CARSUGGEST_DIST, 'index.html'))) {
  app.use('/', express.static(CARSUGGEST_DIST));
} else {
  app.use('/', express.static(path.join(ROOT_DIR, 'public')));
}

function authFromReq(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  return getPlayerByToken(token);
}

app.post('/api/auth/guest', (req, res) => {
  try {
    const { token, player } = createGuestPlayer(req.body?.username);
    res.json({ token, player });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/register', (req, res) => {
  try {
    const { token, player } = registerPlayer(req.body?.username, req.body?.password);
    res.json({ token, player });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { token, player } = loginPlayer(req.body?.username, req.body?.password);
    res.json({ token, player });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/auth/me', (req, res) => {
  const player = authFromReq(req);
  if (!player) return res.status(401).json({ error: 'Invalid or expired session.' });
  res.json({ player });
});

app.get('/api/catalog', (_req, res) => {
  res.json({ ...getCatalogSummary(), events: WORLD_EVENTS });
});

app.post('/api/player/buy-car', (req, res) => {
  const player = authFromReq(req);
  if (!player) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const updated = buyVehicle(player.id, req.body?.carId);
    res.json({ player: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/player/select-car', (req, res) => {
  const player = authFromReq(req);
  if (!player) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const updated = selectVehicle(player.id, req.body?.carId);
    res.json({ player: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/player/customize', (req, res) => {
  const player = authFromReq(req);
  if (!player) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const result = updateVehicleCustomization(player.id, req.body?.carId || player.activeCarId, req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/leaderboards', (_req, res) => {
  res.json(getLeaderboards());
});

const rooms = new RoomManager(io);

app.get('/api/servers', (_req, res) => {
  res.json({ servers: rooms.listPublicServers() });
});

app.post('/api/servers/private', (req, res) => {
  const player = authFromReq(req);
  const hostName = player?.username || 'Driver';
  const room = rooms.createPrivateRoom(hostName);
  res.json({
    room: {
      id: room.id,
      name: room.name,
      inviteCode: room.inviteCode,
      maxPlayers: room.maxPlayers
    }
  });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const player = getPlayerByToken(token);
  if (!player) {
    return next(new Error('Authentication required'));
  }
  socket.data.player = player;
  next();
});

io.on('connection', (socket) => {
  const initialRoom = socket.handshake.auth?.roomId || null;
  try {
    rooms.joinRoom(socket, initialRoom, socket.data.player);
  } catch {
    rooms.joinRoom(socket, null, socket.data.player);
  }

  socket.on('room:join', ({ roomId }) => {
    try {
      const freshPlayer = getPlayerByToken(socket.handshake.auth?.token) || socket.data.player;
      socket.data.player = freshPlayer;
      rooms.joinRoom(socket, roomId, freshPlayer);
    } catch (err) {
      socket.emit('room:error', { error: err.message });
    }
  });

  socket.on('room:create-private', () => {
    const freshPlayer = getPlayerByToken(socket.handshake.auth?.token) || socket.data.player;
    const room = rooms.createPrivateRoom(freshPlayer.username);
    rooms.joinRoom(socket, room.id, freshPlayer);
  });

  socket.on('player:state', (payload) => {
    rooms.updatePlayerState(socket, payload);
  });

  socket.on('player:profile-sync', () => {
    const fresh = getPlayerByToken(socket.handshake.auth?.token);
    if (fresh) {
      socket.data.player = fresh;
      const room = rooms.getRoomForSocket(socket);
      const state = room?.players.get(socket.id);
      if (state) {
        state.carId = fresh.activeCarId;
        state.customization = fresh.customizations[fresh.activeCarId];
        state.level = fresh.level;
        socket.to(room.id).emit('player:state', { socketId: socket.id, ...state });
      }
    }
  });

  socket.on('chat:message', ({ text }) => {
    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return;
    const room = rooms.getRoomForSocket(socket);
    if (!room) return;
    io.to(room.id).emit('chat:message', {
      socketId: socket.id,
      username: socket.data.player.username,
      level: socket.data.player.level,
      text: clean,
      timestamp: Date.now()
    });
  });

  socket.on('event:host', ({ eventId }) => {
    rooms.hostEvent(socket, eventId);
  });

  socket.on('event:join', ({ instanceId }) => {
    rooms.joinEvent(socket, instanceId);
  });

  socket.on('event:start', ({ instanceId }) => {
    rooms.startEvent(socket, instanceId);
  });

  socket.on('event:progress', (payload) => {
    rooms.updateEventProgress(socket, payload);
  });

  socket.on('progression:reward', (payload) => {
    const res = grantReward(socket.data.player.id, payload || {});
    if (res) {
      socket.data.player = res.player;
      socket.emit('progression:updated', res);
    }
  });

  socket.on('world:set-env', ({ worldTime, weather }) => {
    const room = rooms.getRoomForSocket(socket);
    if (!room) return;
    if (typeof worldTime === 'number') room.worldTime = ((worldTime % 24) + 24) % 24;
    if (['sunny', 'rain', 'fog'].includes(weather)) room.weather = weather;
    io.to(room.id).emit('world:env', { worldTime: room.worldTime, weather: room.weather });
  });

  socket.on('disconnect', () => {
    rooms.leaveRoom(socket);
  });
});

setInterval(() => rooms.tick(1), 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Apex Horizon Online server running at http://localhost:${PORT}`);
});

