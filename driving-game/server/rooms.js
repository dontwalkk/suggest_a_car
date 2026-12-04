import crypto from 'node:crypto';
import { MAX_PLAYERS_PER_SERVER, WORLD_EVENTS } from '../shared/catalog.js';

const WEATHER_STATES = ['sunny', 'sunny', 'rain', 'fog'];

export class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.socketRoom = new Map();
    this.ensurePublicRoom();
  }

  createRoom({ id, name, isPrivate = false, inviteCode = null }) {
    const room = {
      id,
      name,
      isPrivate,
      inviteCode,
      maxPlayers: MAX_PLAYERS_PER_SERVER,
      players: new Map(),
      activeEvents: new Map(),
      worldTime: 10.5, // starts at 10:30 AM
      weather: 'sunny',
      weatherTimer: 90,
      createdAt: Date.now()
    };
    this.rooms.set(id, room);
    return room;
  }

  ensurePublicRoom() {
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.players.size < room.maxPlayers) {
        return room;
      }
    }
    const pubCount = Array.from(this.rooms.values()).filter((r) => !r.isPrivate).length + 1;
    return this.createRoom({
      id: `public-${pubCount}`,
      name: `Horizon Public #${pubCount}`,
      isPrivate: false
    });
  }

  createPrivateRoom(hostName) {
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const id = `priv-${code}`;
    return this.createRoom({
      id,
      name: `${hostName}'s Crew`,
      isPrivate: true,
      inviteCode: code
    });
  }

  findRoomByIdOrCode(target) {
    if (!target) return this.ensurePublicRoom();
    if (this.rooms.has(target)) return this.rooms.get(target);
    const upper = String(target).trim().toUpperCase();
    for (const room of this.rooms.values()) {
      if (room.inviteCode === upper) return room;
    }
    return null;
  }

  listPublicServers() {
    this.ensurePublicRoom();
    return Array.from(this.rooms.values())
      .filter((r) => !r.isPrivate)
      .map((r) => ({
        id: r.id,
        name: r.name,
        players: r.players.size,
        maxPlayers: r.maxPlayers,
        weather: r.weather,
        worldTime: r.worldTime
      }));
  }

  joinRoom(socket, targetRoomId, playerProfile) {
    this.leaveRoom(socket);

    let room = this.findRoomByIdOrCode(targetRoomId);
    if (!room) {
      room = this.ensurePublicRoom();
    }
    if (room.players.size >= room.maxPlayers) {
      if (!room.isPrivate) {
        room = this.ensurePublicRoom();
      } else {
        throw new Error('Private server is full.');
      }
    }

    const spawnOffset = room.players.size;
    const spawnAngle = (spawnOffset * 0.9) % (Math.PI * 2);
    const spawnState = {
      socketId: socket.id,
      playerId: playerProfile.id,
      username: playerProfile.username,
      level: playerProfile.level,
      carId: playerProfile.activeCarId,
      customization: playerProfile.customizations[playerProfile.activeCarId],
      x: Math.cos(spawnAngle) * 14,
      y: 0.4,
      z: Math.sin(spawnAngle) * 14 - 40,
      heading: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      speedMph: 0,
      steerAngle: 0,
      wheelSpin: 0,
      nitro: false,
      drifting: false,
      braking: false,
      headlights: false,
      onFoot: false,
      wantedLevel: 0,
      damage: 0,
      updatedAt: Date.now()
    };

    room.players.set(socket.id, spawnState);
    this.socketRoom.set(socket.id, room.id);
    socket.join(room.id);

    socket.emit('room:joined', {
      room: {
        id: room.id,
        name: room.name,
        isPrivate: room.isPrivate,
        inviteCode: room.inviteCode,
        maxPlayers: room.maxPlayers,
        worldTime: room.worldTime,
        weather: room.weather
      },
      selfState: spawnState,
      players: Array.from(room.players.values()).filter((p) => p.socketId !== socket.id),
      activeEvents: Array.from(room.activeEvents.values())
    });

    socket.to(room.id).emit('player:joined', spawnState);
    this.io.to(room.id).emit('chat:system', {
      text: `${playerProfile.username} joined ${room.name}.`,
      timestamp: Date.now()
    });

    return room;
  }

  leaveRoom(socket) {
    const roomId = this.socketRoom.get(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    this.socketRoom.delete(socket.id);
    socket.leave(roomId);
    if (!room) return;

    const existing = room.players.get(socket.id);
    room.players.delete(socket.id);

    for (const [evKey, ev] of room.activeEvents.entries()) {
      ev.participants = ev.participants.filter((p) => p.socketId !== socket.id);
      if (ev.participants.length === 0) {
        room.activeEvents.delete(evKey);
        this.io.to(roomId).emit('event:removed', { instanceId: evKey });
      }
    }

    if (existing) {
      socket.to(roomId).emit('player:left', { socketId: socket.id, username: existing.username });
      this.io.to(roomId).emit('chat:system', {
        text: `${existing.username} left the server.`,
        timestamp: Date.now()
      });
    }

    if (room.isPrivate && room.players.size === 0) {
      this.rooms.delete(roomId);
    }
  }

  getRoomForSocket(socket) {
    const roomId = this.socketRoom.get(socket.id);
    return roomId ? this.rooms.get(roomId) : null;
  }

  updatePlayerState(socket, payload) {
    const room = this.getRoomForSocket(socket);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;

    Object.assign(player, {
      x: Number(payload.x) || 0,
      y: Number(payload.y) || 0,
      z: Number(payload.z) || 0,
      heading: Number(payload.heading) || 0,
      vx: Number(payload.vx) || 0,
      vy: Number(payload.vy) || 0,
      vz: Number(payload.vz) || 0,
      speedMph: Number(payload.speedMph) || 0,
      steerAngle: Number(payload.steerAngle) || 0,
      wheelSpin: Number(payload.wheelSpin) || 0,
      nitro: Boolean(payload.nitro),
      drifting: Boolean(payload.drifting),
      braking: Boolean(payload.braking),
      headlights: Boolean(payload.headlights),
      onFoot: Boolean(payload.onFoot),
      wantedLevel: Number(payload.wantedLevel) || 0,
      damage: Number(payload.damage) || 0,
      carId: payload.carId || player.carId,
      customization: payload.customization || player.customization,
      level: Number(payload.level) || player.level,
      updatedAt: Date.now()
    });

    socket.to(room.id).emit('player:state', {
      socketId: socket.id,
      ...player
    });
  }

  hostEvent(socket, eventId) {
    const room = this.getRoomForSocket(socket);
    if (!room) return null;
    const player = room.players.get(socket.id);
    const eventDef = WORLD_EVENTS.find((e) => e.id === eventId);
    if (!player || !eventDef) return null;

    const instanceId = `${eventId}-${Date.now().toString(36)}`;
    const instance = {
      instanceId,
      eventId,
      name: eventDef.name,
      type: eventDef.type,
      hostSocketId: socket.id,
      hostName: player.username,
      status: 'lobby', // lobby | countdown | active | finished
      participants: [
        {
          socketId: socket.id,
          username: player.username,
          carId: player.carId,
          checkpoint: 0,
          finishedAt: null,
          driftScore: 0
        }
      ],
      createdAt: Date.now()
    };

    room.activeEvents.set(instanceId, instance);
    this.io.to(room.id).emit('event:updated', instance);
    this.io.to(room.id).emit('chat:system', {
      text: `${player.username} opened ${eventDef.name}! Drive to the marker or press Join to race.`,
      timestamp: Date.now()
    });
    return instance;
  }

  joinEvent(socket, instanceId) {
    const room = this.getRoomForSocket(socket);
    if (!room) return null;
    const player = room.players.get(socket.id);
    const ev = room.activeEvents.get(instanceId);
    if (!player || !ev || ev.status !== 'lobby') return null;

    if (!ev.participants.some((p) => p.socketId === socket.id)) {
      ev.participants.push({
        socketId: socket.id,
        username: player.username,
        carId: player.carId,
        checkpoint: 0,
        finishedAt: null,
        driftScore: 0
      });
    }
    this.io.to(room.id).emit('event:updated', ev);
    return ev;
  }

  startEvent(socket, instanceId) {
    const room = this.getRoomForSocket(socket);
    if (!room) return;
    const ev = room.activeEvents.get(instanceId);
    if (!ev || ev.hostSocketId !== socket.id || ev.status !== 'lobby') return;

    ev.status = 'countdown';
    ev.startedAt = Date.now() + 3400;
    this.io.to(room.id).emit('event:started', ev);

    setTimeout(() => {
      if (room.activeEvents.has(instanceId)) {
        ev.status = 'active';
        this.io.to(room.id).emit('event:updated', ev);
      }
    }, 3400);
  }

  updateEventProgress(socket, { instanceId, checkpoint, driftScore, finished, elapsedMs }) {
    const room = this.getRoomForSocket(socket);
    if (!room) return;
    const ev = room.activeEvents.get(instanceId);
    if (!ev) return;
    const part = ev.participants.find((p) => p.socketId === socket.id);
    if (!part) return;

    if (typeof checkpoint === 'number') part.checkpoint = checkpoint;
    if (typeof driftScore === 'number') part.driftScore = driftScore;
    if (finished && !part.finishedAt) {
      part.finishedAt = elapsedMs || Date.now() - ev.startedAt;
      const rank = ev.participants.filter((p) => p.finishedAt !== null).length;
      this.io.to(room.id).emit('chat:system', {
        text: `${part.username} finished ${ev.name} in P${rank} (${(part.finishedAt / 1000).toFixed(2)}s)!`,
        timestamp: Date.now()
      });
    }
    this.io.to(room.id).emit('event:updated', ev);
  }

  tick(dtSec) {
    for (const room of this.rooms.values()) {
      // 1 full 24-hour cycle every ~8 minutes (0.05 hr/sec)
      room.worldTime = (room.worldTime + dtSec * 0.05) % 24;
      room.weatherTimer -= dtSec;
      if (room.weatherTimer <= 0) {
        room.weatherTimer = 75 + Math.random() * 65;
        room.weather = WEATHER_STATES[Math.floor(Math.random() * WEATHER_STATES.length)];
        this.io.to(room.id).emit('world:env', {
          worldTime: room.worldTime,
          weather: room.weather
        });
      }
    }
  }
}

