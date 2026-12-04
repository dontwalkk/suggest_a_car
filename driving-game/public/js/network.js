import * as THREE from 'three';
import { buildVehicleMesh, buildDriverCharacterMesh, createNameplateSprite } from './vehicles.js';

export class MultiplayerClient {
  constructor(scene, callbacks = {}) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.socket = null;
    this.connected = false;
    this.currentRoom = null;
    this.remotePlayers = new Map(); // socketId -> entity
    this.sendAccum = 0;
  }

  connect(token, roomId = null) {
    if (this.socket) {
      this.socket.disconnect();
    }

    this.socket = window.io({
      auth: { token, roomId }
    });

    this.socket.on('connect', () => {
      this.connected = true;
    });

    this.socket.on('disconnect', () => {
      this.connected = false;
    });

    this.socket.on('room:joined', (payload) => {
      this.clearAllRemotes();
      this.currentRoom = payload.room;
      for (const p of payload.players) {
        this.upsertRemote(p, true);
      }
      this.callbacks.onRoomJoined?.(payload);
    });

    this.socket.on('room:error', (err) => {
      this.callbacks.onToast?.(err.error || 'Server error');
    });

    this.socket.on('player:joined', (state) => {
      this.upsertRemote(state, true);
      this.callbacks.onPlayerCountChange?.(this.remotePlayers.size + 1);
    });

    this.socket.on('player:left', ({ socketId }) => {
      this.removeRemote(socketId);
      this.callbacks.onPlayerCountChange?.(this.remotePlayers.size + 1);
    });

    this.socket.on('player:state', (state) => {
      this.upsertRemote(state, false);
    });

    this.socket.on('world:env', (env) => {
      this.callbacks.onWorldEnv?.(env);
    });

    this.socket.on('chat:message', (msg) => {
      this.callbacks.onChat?.(msg, false);
    });

    this.socket.on('chat:system', (msg) => {
      this.callbacks.onChat?.(msg, true);
    });

    this.socket.on('event:updated', (ev) => {
      this.callbacks.onEventUpdated?.(ev);
    });

    this.socket.on('event:started', (ev) => {
      this.callbacks.onEventStarted?.(ev);
    });

    this.socket.on('event:removed', ({ instanceId }) => {
      this.callbacks.onEventRemoved?.(instanceId);
    });

    this.socket.on('progression:updated', (res) => {
      this.callbacks.onProgressionUpdated?.(res);
    });
  }

  joinRoom(roomId) {
    this.socket?.emit('room:join', { roomId });
  }

  createPrivateRoom() {
    this.socket?.emit('room:create-private');
  }

  syncProfile() {
    this.socket?.emit('player:profile-sync');
  }

  sendChat(text) {
    this.socket?.emit('chat:message', { text });
  }

  hostEvent(eventId) {
    this.socket?.emit('event:host', { eventId });
  }

  joinEvent(instanceId) {
    this.socket?.emit('event:join', { instanceId });
  }

  startEvent(instanceId) {
    this.socket?.emit('event:start', { instanceId });
  }

  sendEventProgress(payload) {
    this.socket?.emit('event:progress', payload);
  }

  sendReward(payload) {
    this.socket?.emit('progression:reward', payload);
  }

  setWorldEnv(worldTime, weather) {
    this.socket?.emit('world:set-env', { worldTime, weather });
  }

  sendLocalState(dt, state) {
    if (!this.socket || !this.connected) return;
    this.sendAccum += dt;
    if (this.sendAccum < 0.045) return; // ~22 Hz smooth update rate
    this.sendAccum = 0;
    this.socket.emit('player:state', state);
  }

  upsertRemote(state, immediate = false) {
    let entity = this.remotePlayers.get(state.socketId);
    const customSignature = JSON.stringify({ carId: state.carId, c: state.customization });

    if (!entity) {
      const carMesh = buildVehicleMesh(state.carId, state.customization, false);
      const footMesh = buildDriverCharacterMesh(state.customization?.color || '#00e5ff');
      const nameplate = createNameplateSprite(state.username || 'Driver', state.level || 1);
      footMesh.visible = false;

      const root = new THREE.Group();
      root.add(carMesh);
      root.add(footMesh);
      root.add(nameplate);
      root.position.set(state.x, state.y, state.z);
      root.rotation.y = state.heading || 0;
      this.scene.add(root);

      entity = {
        socketId: state.socketId,
        username: state.username,
        level: state.level,
        root,
        carMesh,
        footMesh,
        nameplate,
        customSignature,
        x: state.x,
        y: state.y,
        z: state.z,
        heading: state.heading || 0,
        targetX: state.x,
        targetY: state.y,
        targetZ: state.z,
        targetHeading: state.heading || 0,
        vx: state.vx || 0,
        vz: state.vz || 0,
        steerAngle: 0,
        wheelSpin: 0,
        nitro: false,
        drifting: false,
        onFoot: Boolean(state.onFoot),
        lastUpdate: performance.now()
      };
      this.remotePlayers.set(state.socketId, entity);
      return;
    }

    // Rebuild car mesh if player changed vehicle or paint/parts
    if (entity.customSignature !== customSignature) {
      entity.root.remove(entity.carMesh);
      entity.carMesh = buildVehicleMesh(state.carId, state.customization, false);
      entity.root.add(entity.carMesh);
      entity.customSignature = customSignature;
    }

    entity.targetX = state.x;
    entity.targetY = state.y;
    entity.targetZ = state.z;
    entity.targetHeading = state.heading || 0;
    entity.vx = state.vx || 0;
    entity.vz = state.vz || 0;
    entity.steerAngle = state.steerAngle || 0;
    entity.wheelSpin = state.wheelSpin || 0;
    entity.nitro = Boolean(state.nitro);
    entity.drifting = Boolean(state.drifting);
    entity.onFoot = Boolean(state.onFoot);
    entity.lastUpdate = performance.now();

    if (immediate) {
      entity.x = state.x;
      entity.y = state.y;
      entity.z = state.z;
      entity.heading = state.heading || 0;
    }
  }

  removeRemote(socketId) {
    const entity = this.remotePlayers.get(socketId);
    if (!entity) return;
    this.scene.remove(entity.root);
    this.remotePlayers.delete(socketId);
  }

  clearAllRemotes() {
    for (const id of Array.from(this.remotePlayers.keys())) {
      this.removeRemote(id);
    }
  }

  interpolateRemotes(dt) {
    const now = performance.now();
    const list = [];

    for (const entity of this.remotePlayers.values()) {
      // Short dead-reckoning prediction (capped at 180ms) + exponential smoothing
      const ageSec = Math.min(0.18, (now - entity.lastUpdate) / 1000);
      const predX = entity.targetX + entity.vx * ageSec;
      const predZ = entity.targetZ + entity.vz * ageSec;

      const dist = Math.hypot(predX - entity.x, predZ - entity.z);
      const blend = dist > 35 ? 1 : Math.min(1, dt * 13);

      entity.x += (predX - entity.x) * blend;
      entity.y += (entity.targetY - entity.y) * blend;
      entity.z += (predZ - entity.z) * blend;

      // Shortest-angle heading interpolation
      let diff = ((entity.targetHeading - entity.heading + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      entity.heading += diff * Math.min(1, dt * 14);

      entity.root.position.set(entity.x, entity.y, entity.z);
      entity.root.rotation.y = entity.heading;

      entity.carMesh.visible = !entity.onFoot;
      entity.footMesh.visible = entity.onFoot;

      const ud = entity.carMesh.userData;
      if (ud?.wheels) {
        for (const w of ud.wheels) {
          if (w.isFront) w.steerPivot.rotation.y = entity.steerAngle;
          w.spinGroup.rotation.x = entity.wheelSpin;
        }
      }
      if (ud?.nitroFlames) {
        for (const f of ud.nitroFlames) f.visible = entity.nitro;
      }

      list.push(entity);
    }

    return list;
  }
}
