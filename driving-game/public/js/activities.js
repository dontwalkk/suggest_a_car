import * as THREE from 'three';
import { WORLD_EVENTS } from '/shared/catalog.js';
import { buildVehicleMesh } from './vehicles.js';

export class ActivityManager {
  constructor(scene, network, audio, callbacks = {}) {
    this.scene = scene;
    this.network = network;
    this.audio = audio;
    this.callbacks = callbacks;

    this.roomEvents = new Map(); // instanceId -> server event
    this.active = null; // current local event run
    this.checkpointMesh = null;
    this.aiRacers = [];
    this.wantedLevel = 0;
    this.escapeProgress = 0;
    this.nearbyEvent = null;
    this.nearbyLobby = null;
  }

  setRoomEvents(events = []) {
    this.roomEvents.clear();
    for (const ev of events) {
      this.roomEvents.set(ev.instanceId, ev);
    }
  }

  onEventUpdated(ev) {
    this.roomEvents.set(ev.instanceId, ev);
    if (this.active && this.active.instanceId === ev.instanceId) {
      this.active.serverEvent = ev;
    }
  }

  onEventRemoved(instanceId) {
    this.roomEvents.delete(instanceId);
  }

  onEventStarted(ev) {
    this.roomEvents.set(ev.instanceId, ev);
    if (this.active && this.active.instanceId === ev.instanceId) {
      this.beginCountdown(ev.eventId, ev.instanceId, ev);
    }
  }

  findNearbyPrompt(physics) {
    if (this.active) return null;
    this.nearbyEvent = null;
    this.nearbyLobby = null;

    for (const ev of WORLD_EVENTS) {
      const d = Math.hypot(physics.x - ev.start.x, physics.z - ev.start.z);
      if (d < 14) {
        this.nearbyEvent = ev;
        for (const inst of this.roomEvents.values()) {
          if (inst.eventId === ev.id && inst.status === 'lobby') {
            this.nearbyLobby = inst;
            break;
          }
        }
        if (this.nearbyLobby) {
          return `Press [F] to Join/Start "${ev.name}" (${this.nearbyLobby.participants.length} players)`;
        }
        return `Press [F] to Start "${ev.name}" (${ev.type.toUpperCase()})`;
      }
    }
    return null;
  }

  triggerNearbyAction(physics) {
    if (this.active) return;
    if (this.nearbyLobby) {
      const amHost = this.nearbyLobby.hostSocketId === this.network.socket?.id;
      if (amHost) {
        this.network.startEvent(this.nearbyLobby.instanceId);
      } else {
        this.network.joinEvent(this.nearbyLobby.instanceId);
        this.active = { instanceId: this.nearbyLobby.instanceId, waitingForStart: true };
        this.callbacks.onToast?.(`Joined ${this.nearbyLobby.name}! Waiting for host...`);
      }
      return;
    }
    if (this.nearbyEvent) {
      this.startSoloOrMultiplayer(this.nearbyEvent.id, physics);
    }
  }

  startSoloOrMultiplayer(eventId, physics) {
    const def = WORLD_EVENTS.find((e) => e.id === eventId);
    if (!def) return;

    // If online with other players in room, host a lobby so others can join, or start immediately
    if (this.network.remotePlayers.size > 0) {
      const existing = Array.from(this.roomEvents.values()).find(
        (e) => e.eventId === eventId && e.status === 'lobby'
      );
      if (existing) {
        this.network.joinEvent(existing.instanceId);
        this.active = { instanceId: existing.instanceId, waitingForStart: true };
        this.callbacks.onToast?.(`Joined ${def.name} lobby!`);
        return;
      }
    }

    // Start immediately (and broadcast if desired)
    this.beginCountdown(eventId, null, null, physics);
  }

  hostMultiplayerLobby(eventId) {
    this.network.hostEvent(eventId);
    this.callbacks.onToast?.('Multiplayer race lobby opened! Others can join now.');
  }

  beginCountdown(eventId, instanceId = null, serverEvent = null, physics = null) {
    const def = WORLD_EVENTS.find((e) => e.id === eventId);
    if (!def) return;

    this.cleanupRun();

    if (physics) {
      physics.onFoot = false;
      physics.x = def.start.x;
      physics.z = def.start.z;
      physics.heading = def.start.heading;
      physics.vx = 0;
      physics.vz = 0;
      physics.damage = 0;
      physics.syncBodyTransform?.(def.start.x, 0.14, def.start.z, def.start.heading);
    }

    this.active = {
      def,
      instanceId,
      serverEvent,
      phase: 'countdown',
      countdownTimer: 3.2,
      elapsedMs: 0,
      cpIndex: 0,
      driftScore: 0,
      frozenControls: true
    };

    // Spawn AI competitors for Street, Checkpoint, and Drag races
    if (['street', 'checkpoint', 'drag'].includes(def.type)) {
      this.spawnAIRacers(def);
    }
    this.placeCheckpointBeacon(def.checkpoints[0]);
  }

  spawnAIRacers(def) {
    const aiCars = [
      { carId: 'chevrolet-corvette', color: '#e11d48', speed: def.type === 'drag' ? 54 : 38 },
      { carId: 'ford-mustang-gt', color: '#0284c7', speed: def.type === 'drag' ? 51 : 35 },
      { carId: 'porsche-911', color: '#dc2626', speed: def.type === 'drag' ? 49 : 36 }
    ];
    aiCars.forEach((cfg, idx) => {
      const mesh = buildVehicleMesh(cfg.carId, { color: cfg.color, finish: 'metallic', rims: 'sport-5', spoiler: 'street-wing', bodyKit: 'stock' });
      const lateral = (idx + 1) * 3.8 * (idx % 2 === 0 ? 1 : -1);
      const sx = def.start.x + Math.cos(def.start.heading) * lateral;
      const sz = def.start.z - Math.sin(def.start.heading) * lateral;
      mesh.position.set(sx, 0, sz);
      mesh.rotation.y = def.start.heading;
      this.scene.add(mesh);
      this.aiRacers.push({
        mesh,
        x: sx,
        z: sz,
        heading: def.start.heading,
        cpIndex: 0,
        speed: cfg.speed,
        finished: false
      });
    });
  }

  placeCheckpointBeacon(cp) {
    if (this.checkpointMesh) {
      this.scene.remove(this.checkpointMesh);
    }
    if (!cp) return;
    const group = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(6.5, 0.35, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0x00e5ff })
    );
    ring.position.y = 4.5;
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 5.5, 0.25, 24),
      new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.3 })
    );
    pillar.position.y = 0.15;
    group.add(ring, pillar);
    group.position.set(cp.x, 0, cp.z);
    this.scene.add(group);
    this.checkpointMesh = group;
  }

  triggerPoliceChase() {
    this.wantedLevel = Math.min(5, Math.max(2, this.wantedLevel + 1));
    this.escapeProgress = 0;
    this.callbacks.onToast?.(`POLICE PURSUIT LEVEL ${this.wantedLevel}! Outrun the cruisers to escape!`);
  }

  update(dt, physics, world) {
    // Police Pursuit logic
    if (this.wantedLevel > 0) {
      let nearestCop = Infinity;
      for (const cop of world.policeUnits) {
        const d = Math.hypot(cop.x - physics.x, cop.z - physics.z);
        if (d < nearestCop) nearestCop = d;
      }
      if (nearestCop > 75 && physics.speedMph > 25) {
        this.escapeProgress += dt * 16;
      } else if (nearestCop < 25) {
        this.escapeProgress = Math.max(0, this.escapeProgress - dt * 10);
      }

      if (this.escapeProgress >= 100) {
        const rewardMoney = 1800 * this.wantedLevel;
        const rewardXp = 180 * this.wantedLevel;
        this.network.sendReward({
          money: rewardMoney,
          xp: rewardXp,
          statsDelta: { policeEscapes: 1 }
        });
        this.callbacks.onToast?.(`ESCAPED POLICE! +$${rewardMoney.toLocaleString()} & +${rewardXp} XP`);
        this.wantedLevel = 0;
        this.escapeProgress = 0;
      }
    }

    if (!this.active || this.active.waitingForStart) return null;

    const run = this.active;
    const def = run.def;

    if (run.phase === 'countdown') {
      const prevSec = Math.ceil(run.countdownTimer);
      run.countdownTimer -= dt;
      const curSec = Math.ceil(run.countdownTimer);
      if (curSec !== prevSec && curSec > 0) {
        this.audio.playBeep(520, 0.14);
      }
      if (run.countdownTimer <= 0) {
        run.phase = 'active';
        run.frozenControls = false;
        this.audio.playBeep(880, 0.25);
      }
      return {
        countdownText: run.countdownTimer > 0 ? String(Math.ceil(run.countdownTimer)) : 'GO!',
        active: run
      };
    }

    run.elapsedMs += dt * 1000;

    // Update AI racers
    for (const ai of this.aiRacers) {
      if (ai.finished) continue;
      const target = def.checkpoints[ai.cpIndex];
      if (!target) {
        ai.finished = true;
        continue;
      }
      const dx = target.x - ai.x;
      const dz = target.z - ai.z;
      const dist = Math.hypot(dx, dz);
      ai.heading = Math.atan2(dx, dz);
      ai.x += (dx / (dist || 1)) * ai.speed * dt;
      ai.z += (dz / (dist || 1)) * ai.speed * dt;
      ai.mesh.position.set(ai.x, 0, ai.z);
      ai.mesh.rotation.y = ai.heading;
      if (dist < 10) ai.cpIndex += 1;
    }

    if (this.checkpointMesh) {
      this.checkpointMesh.rotation.y += dt * 1.6;
    }

    // Mode-specific rules
    if (def.type === 'drift') {
      if (physics.drifting) {
        run.driftScore += Math.abs(physics.driftIntensity) * 420 * dt;
      }
      const remainSec = Math.max(0, (def.durationSec || 60) - run.elapsedMs / 1000);
      if (remainSec <= 0) {
        this.finishRun(true);
      }
      return { active: run, remainSec };
    }

    if (def.type === 'delivery' && run.elapsedMs / 1000 >= (def.timeLimitSec || 75)) {
      this.finishRun(false);
      return { active: run };
    }

    // Checkpoint reach check
    const targetCp = def.checkpoints[run.cpIndex];
    if (targetCp) {
      const dist = Math.hypot(physics.x - targetCp.x, physics.z - targetCp.z);
      if (dist < 11.5) {
        this.audio.playBeep(760, 0.1);
        run.cpIndex += 1;
        if (run.instanceId) {
          this.network.sendEventProgress({
            instanceId: run.instanceId,
            checkpoint: run.cpIndex,
            finished: run.cpIndex >= def.checkpoints.length,
            elapsedMs: run.elapsedMs
          });
        }
        if (run.cpIndex >= def.checkpoints.length) {
          this.finishRun(true);
        } else {
          this.placeCheckpointBeacon(def.checkpoints[run.cpIndex]);
        }
      }
    }

    return { active: run };
  }

  finishRun(success) {
    if (!this.active) return;
    const run = this.active;
    const def = run.def;

    if (!success) {
      this.callbacks.onToast?.(`${def.name} failed — time expired!`);
      this.cleanupRun();
      return;
    }

    const aiFinishedCount = this.aiRacers.filter((a) => a.finished).length;
    const pos = aiFinishedCount + 1;
    const winMult = pos === 1 ? 1.25 : pos === 2 ? 0.9 : 0.7;

    const money = Math.round(def.rewardMoney * winMult);
    const xp = Math.round(def.rewardXp * winMult);

    this.network.sendReward({
      money,
      xp,
      statsDelta: {
        eventsCompleted: 1,
        racesWon: pos === 1 ? 1 : 0
      },
      driftScore: def.type === 'drift' ? Math.floor(run.driftScore) : 0,
      timeMs: def.type !== 'drift' ? Math.floor(run.elapsedMs) : 0,
      eventId: def.id
    });

    const summary =
      def.type === 'drift'
        ? `Drift Score: ${Math.floor(run.driftScore).toLocaleString()} pts`
        : `Finished P${pos} in ${(run.elapsedMs / 1000).toFixed(2)}s`;

    this.callbacks.onToast?.(`${def.name} Complete! ${summary} (+$${money.toLocaleString()}, +${xp} XP)`);
    this.cleanupRun();
  }

  cleanupRun() {
    if (this.checkpointMesh) {
      this.scene.remove(this.checkpointMesh);
      this.checkpointMesh = null;
    }
    for (const ai of this.aiRacers) {
      this.scene.remove(ai.mesh);
    }
    this.aiRacers = [];
    this.active = null;
  }

  getActiveTargetPos() {
    if (!this.active || !this.active.def) return null;
    return this.active.def.checkpoints[this.active.cpIndex] || null;
  }
}

