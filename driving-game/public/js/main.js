import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VEHICLES, VEHICLE_MAP, defaultCustomization } from '/shared/catalog.js';
import { GameWorld } from './world.js';
import { buildVehicleMesh, buildDriverCharacterMesh, ParticlePool } from './vehicles.js';
import { DrivingPhysics, VEHICLE_PHYSICS_CONFIG } from './physics.js';
import { CameraController } from './camera.js';
import { MultiplayerClient } from './network.js';
import { ActivityManager } from './activities.js';
import { SoundEngine } from './audio.js';
import { UIController } from './ui.js';

class ApexHorizonGame {
  constructor() {
    this.token = localStorage.getItem('apex_token') || null;
    this.player = null;
    this.inWorld = false;
    this.worldTime = 10.5;
    this.weather = 'sunny';
    this.keys = new Set();
    this.touchState = { left: false, right: false, throttle: false, brake: false, handbrake: false, nitro: false };
    this.headlightsOn = false;
    this.distanceAccum = 0;

    this.initRenderer();
    this.world = new GameWorld(this.scene);
    this.particles = new ParticlePool(this.scene);
    this.physics = new DrivingPhysics();
    this.physicsAccumulator = 0;
    this.physicsReady = false;
    this.physics.init(this.world).then(() => {
      this.physicsReady = true;
    }).catch((err) => {
      console.error('Rapier physics init error:', err);
    });
    this.cameraCtrl = new CameraController(this.camera);
    this.audio = new SoundEngine();

    this.network = new MultiplayerClient(this.scene, {
      onRoomJoined: (payload) => {
        this.worldTime = payload.room.worldTime;
        this.weather = payload.room.weather;
        this.activities.setRoomEvents(payload.activeEvents);
        this.ui.toast(`Connected to ${payload.room.name}`);
      },
      onWorldEnv: (env) => {
        if (typeof env.worldTime === 'number') this.worldTime = env.worldTime;
        if (env.weather) this.weather = env.weather;
      },
      onChat: (msg, sys) => this.ui.appendChat(msg, sys),
      onEventUpdated: (ev) => this.activities.onEventUpdated(ev),
      onEventStarted: (ev) => this.activities.onEventStarted(ev),
      onEventRemoved: (id) => this.activities.onEventRemoved(id),
      onProgressionUpdated: ({ player, leveledUp }) => {
        this.player = player;
        this.ui.updatePlayerInfo(player);
        if (leveledUp) {
          this.audio.playBeep(980, 0.25);
          this.ui.toast(`LEVEL UP! You reached Level ${player.level}!`);
        }
      },
      onToast: (t) => this.ui.toast(t)
    });

    this.activities = new ActivityManager(this.scene, this.network, this.audio, {
      onToast: (t) => this.ui.toast(t)
    });

    this.ui = new UIController(this);

    this.localCarRoot = new THREE.Group();
    this.localCarMesh = buildVehicleMesh('audi-rsq8', null, true);
    this.localFootMesh = buildDriverCharacterMesh('#00e5ff');
    this.localFootMesh.visible = false;
    this.localCarRoot.add(this.localCarMesh, this.localFootMesh);
    this.scene.add(this.localCarRoot);

    this.bindInputs();
    this.bootstrapSession();
    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  initRenderer() {
    const container = document.getElementById('game-container');
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.2, 1100);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Environment map for realistic car clearcoat, chrome, and glass reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.72;
    pmrem.dispose();

    // Post-processing pipeline (HDR Bloom + ACES Output)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.34, // strength
      0.45, // radius
      0.88  // threshold (keeps sky clean while glowing headlights, taillights, neon, nitro)
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  async bootstrapSession() {
    if (this.token) {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${this.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        this.onAuthenticated(this.token, data.player);
        return;
      }
    }
    // Auto-create instant guest profile so player can click PLAY ONLINE with zero friction
    await this.authenticate('guest', '');
  }

  async authenticate(mode, username, password = '') {
    const endpoint =
      mode === 'login' ? '/api/auth/login' : mode === 'register' ? '/api/auth/register' : '/api/auth/guest';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Authentication failed');
    this.onAuthenticated(data.token, data.player);
  }

  onAuthenticated(token, player) {
    this.token = token;
    this.player = player;
    localStorage.setItem('apex_token', token);
    this.ui.updatePlayerInfo(player);
    this.rebuildLocalVehicle();

    const params = new URLSearchParams(location.search);
    const inviteRoom = params.get('room');
    const testCar = params.get('car') || (new URLSearchParams(location.hash.split('?')[1] || '')).get('car');
    this.network.connect(token, inviteRoom);

    if (testCar) {
      setTimeout(() => {
        this.testDriveCar(testCar);
      }, 150);
    }

    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'TEST_DRIVE' && ev.data.carId) {
        this.testDriveCar(ev.data.carId);
      }
    });
  }

  testDriveCar(carId) {
    const v = VEHICLE_MAP[carId] || VEHICLES.find((x) => x.id === carId || String(x.dbId) === String(carId));
    if (!v || !this.player) return;
    this.testDriveActive = true;
    this.testDriveVehicle = v;
    this.player.activeCarId = v.id;
    if (!this.player.customizations[v.id]) {
      this.player.customizations[v.id] = defaultCustomization(v.id);
    }
    this.rebuildLocalVehicle();
    this.physics.damage = 0;
    this.physics.nitroAmount = 100;
    this.network.syncProfile();
    this.ui.updatePlayerInfo(this.player);
    this.enterWorld();
    this.ui.toast(`🏎️ Test Driving ${v.name} (${v.hp} HP • ${v.accelTime})!`);
  }

  rebuildLocalVehicle() {
    if (!this.player) return;
    this.localCarRoot.remove(this.localCarMesh);
    const custom = this.player.customizations?.[this.player.activeCarId];
    this.localCarMesh = buildVehicleMesh(this.player.activeCarId, custom, true);
    this.localCarRoot.add(this.localCarMesh);
    this.physics.configureVehicle(this.player.activeCarId, custom, false);
  }

  async buyCar(carId) {
    const res = await fetch('/api/player/buy-car', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ carId })
    });
    const data = await res.json();
    if (!res.ok) {
      this.ui.toast(data.error);
      return;
    }
    this.player = data.player;
    this.ui.updatePlayerInfo(this.player);
    this.rebuildLocalVehicle();
    this.network.syncProfile();
    this.ui.toast(`Purchased & equipped new vehicle!`);
  }

  async selectCar(carId) {
    const res = await fetch('/api/player/select-car', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ carId })
    });
    const data = await res.json();
    if (!res.ok) {
      this.ui.toast(data.error);
      return;
    }
    this.player = data.player;
    this.ui.updatePlayerInfo(this.player);
    this.rebuildLocalVehicle();
    this.network.syncProfile();
  }

  async customizeCar(patch) {
    const res = await fetch('/api/player/customize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ carId: this.player.activeCarId, ...patch })
    });
    const data = await res.json();
    if (!res.ok) {
      this.ui.toast(data.error);
      return;
    }
    this.player = data.player;
    this.ui.updatePlayerInfo(this.player);
    this.rebuildLocalVehicle();
    this.network.syncProfile();
  }

  enterWorld() {
    this.audio.init();
    this.audio.stopMenuMusic();
    this.inWorld = true;
    this.ui.showHUD();
  }

  bindInputs() {
    window.addEventListener('keydown', (e) => {
      if (document.activeElement === this.ui.els.chatInput) {
        if (e.key === 'Escape') this.ui.els.chatInput.blur();
        return;
      }
      if (document.activeElement?.tagName === 'INPUT') return;

      const code = e.code;
      this.keys.add(code);

      if (!this.inWorld) {
        this.audio.startMenuMusic();
        return;
      }

      if (code === 'Escape') {
        if (this.ui.isModalOpen()) this.ui.closeModal();
        else this.ui.openModal('pause');
      } else if (code === 'Enter') {
        e.preventDefault();
        this.ui.els.chatInput.focus();
      } else if (code === 'KeyC') {
        const mode = this.cameraCtrl.cycleMode();
        this.ui.toast(mode.label);
      } else if (code === 'KeyE') {
        const res = this.physics.toggleOnFoot();
        this.ui.toast(res.message);
      } else if (code === 'KeyR') {
        this.physics.summonOrRecoverCar();
        this.ui.toast('Vehicle repaired & reset.');
      } else if (code === 'KeyF') {
        this.activities.triggerNearbyAction(this.physics);
      } else if (code === 'KeyP') {
        this.activities.triggerPoliceChase();
      } else if (code === 'KeyL') {
        this.headlightsOn = !this.headlightsOn;
      } else if (code === 'KeyG') {
        this.ui.openModal('garage');
      } else if (code === 'KeyB') {
        this.ui.openModal('shop');
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // Touch bindings
    const bindHold = (id, field) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const on = (e) => { e.preventDefault(); this.touchState[field] = true; };
      const off = (e) => { e.preventDefault(); this.touchState[field] = false; };
      btn.addEventListener('touchstart', on, { passive: false });
      btn.addEventListener('touchend', off, { passive: false });
      btn.addEventListener('mousedown', on);
      btn.addEventListener('mouseup', off);
      btn.addEventListener('mouseleave', off);
    };
    bindHold('touch-left', 'left');
    bindHold('touch-right', 'right');
    bindHold('touch-gas', 'throttle');
    bindHold('touch-brake', 'brake');
    bindHold('touch-drift', 'handbrake');
    bindHold('touch-nitro', 'nitro');

    document.getElementById('touch-cam')?.addEventListener('click', () => this.cameraCtrl.cycleMode());
    document.getElementById('touch-exit')?.addEventListener('click', () => {
      const res = this.physics.toggleOnFoot();
      this.ui.toast(res.message);
    });
    document.getElementById('touch-action')?.addEventListener('click', () => this.activities.triggerNearbyAction(this.physics));
  }

  getInputState() {
    const blocked = !this.inWorld || this.ui.isModalOpen() || document.activeElement === this.ui.els.chatInput || this.activities.active?.frozenControls;
    if (blocked) {
      return { throttle: false, brake: false, left: false, right: false, handbrake: false, nitro: false, sensitivity: this.ui.settings.sensitivity };
    }
    return {
      throttle: this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchState.throttle,
      brake: this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchState.brake,
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchState.left,
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchState.right,
      handbrake: this.keys.has('Space') || this.touchState.handbrake,
      nitro: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchState.nitro,
      sensitivity: this.ui.settings.sensitivity
    };
  }

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    try {
      const dt = Math.min(0.067, Math.max(0.001, (now - this.lastFrame) / 1000));
      this.lastFrame = now;

      this.worldTime = (this.worldTime + dt * 0.05) % 24;
      const remotes = this.network.interpolateRemotes(dt);
      this.world.update(dt, this.worldTime, this.weather, this.physics, this.activities.wantedLevel);

      if (this.inWorld && this.player) {
        const input = this.getInputState();
        const custom = this.player.customizations?.[this.player.activeCarId];

        // Fixed 60Hz physics timestep decoupled from monitor render FPS
        const FIXED_DT = VEHICLE_PHYSICS_CONFIG.fixedTimestep;
        this.physicsAccumulator = Math.min(FIXED_DT * 4, this.physicsAccumulator + dt);
        let stepRes = {
          stats: this.physics.getUpgradedStats(this.player.activeCarId, custom),
          driftBanked: 0,
          atGasStation: false,
          hitSomething: false
        };

        while (this.physicsAccumulator >= FIXED_DT) {
          const sub = this.physics.step(FIXED_DT, input, this.player.activeCarId, custom, this.world, remotes);
          stepRes.stats = sub.stats;
          stepRes.driftBanked += sub.driftBanked;
          if (sub.atGasStation) stepRes.atGasStation = true;
          if (sub.hitSomething) stepRes.hitSomething = true;

          if (this.physics.collisionImpulse > 4) {
            this.audio.playCrash(Math.min(1, this.physics.collisionImpulse / 25));
            this.cameraCtrl.addShake(Math.min(0.9, this.physics.collisionImpulse / 20));
            if (this.physics.collisionImpulse > 14 && this.activities.wantedLevel < 2 && Math.random() < 0.35) {
              this.activities.triggerPoliceChase();
            }
          }
          this.physicsAccumulator -= FIXED_DT;
        }

        if (stepRes.driftBanked > 0) {
          const cash = Math.min(1500, Math.round(stepRes.driftBanked * 0.25));
          const xp = Math.min(250, Math.round(stepRes.driftBanked * 0.06));
          this.network.sendReward({ money: cash, xp, driftScore: stepRes.driftBanked });
          this.ui.toast(`Drift Banked! ${stepRes.driftBanked.toLocaleString()} pts (+$${cash})`);
        }

        // Track distance for exploration XP
        this.distanceAccum += Math.hypot(this.physics.vx, this.physics.vz) * dt * 0.000621371;
        if (this.distanceAccum >= 0.5) {
          const miles = this.distanceAccum;
          this.distanceAccum = 0;
          this.network.sendReward({ money: 150, xp: 40, statsDelta: { distanceMiles: miles } });
        }

        // Sync visual car/character transforms from Rapier 3D chassis quaternion & position
        if (this.physics.onFoot) {
          this.localCarMesh.visible = true;
          this.localCarMesh.position.set(
            this.physics.parkedCar.x - this.physics.x,
            this.physics.parkedCar.y - this.physics.y,
            this.physics.parkedCar.z - this.physics.z
          );
          this.localCarMesh.rotation.set(0, this.physics.parkedCar.heading - this.physics.heading, 0);
          this.localFootMesh.visible = true;
          this.localCarRoot.position.set(this.physics.x, this.physics.y, this.physics.z);
          this.localCarRoot.rotation.set(0, this.physics.heading, 0);
        } else {
          this.localCarMesh.visible = true;
          this.localCarMesh.position.set(0, 0, 0);
          this.localCarMesh.rotation.set(0, 0, 0);
          this.localFootMesh.visible = false;
          this.localCarRoot.position.set(this.physics.x, this.physics.y, this.physics.z);
          this.localCarRoot.quaternion.set(
            this.physics.quaternion.x,
            this.physics.quaternion.y,
            this.physics.quaternion.z,
            this.physics.quaternion.w
          );
        }

        // Independent 4-wheel steering, spin & live suspension compression/rebound
        const ud = this.localCarMesh.userData;
        if (ud?.wheels) {
          ud.wheels.forEach((w, idx) => {
            const ws = this.physics.wheelStates[idx];
            const spinVal = (ws ? ws.spin : this.physics.wheelSpin) * (w.spinSign ?? 1);
            if (w.isFront) w.steerPivot.rotation.y = ws ? ws.steer : this.physics.steerAngle;
            if (w.spinAxis === 'z') {
              w.spinGroup.rotation.z = spinVal;
            } else {
              w.spinGroup.rotation.x = spinVal;
            }
            if (ws) {
              const restRad = this.physics.wheelRadii[idx] || 0.36;
              const travelDelta = (ws.connY - ws.suspLength) - restRad;
              const baseY = w.steerPivot.userData.baseY ?? restRad;
              w.steerPivot.position.y = baseY + travelDelta;
            }
          });
        }
        if (ud?.nitroFlames) {
          for (const f of ud.nitroFlames) {
            f.visible = this.physics.nitroActive;
            if (f.visible) f.scale.y = 0.8 + Math.random() * 0.5;
          }
        }
        if (ud?.tailLights) {
          const braking = input.brake || input.handbrake;
          for (const tl of ud.tailLights) {
            tl.material.color.setHex(braking ? 0xff4d6d : 0x7f1d1d);
          }
        }
        if (ud?.headSpot) {
          const isNight = this.worldTime < 6 || this.worldTime > 19;
          ud.headSpot.intensity = this.headlightsOn || isNight ? 2.8 : 0;
        }

        if (!this.physics.onFoot && this.physics.drifting && Math.random() < 0.7) {
          const rx = this.physics.x - Math.sin(this.physics.heading) * 1.4;
          const rz = this.physics.z - Math.cos(this.physics.heading) * 1.4;
          this.particles.emit(rx, this.physics.y + 0.25, rz, 0xe2e8f0, 1.1, 1.4);
        }
        if (!this.physics.onFoot && this.physics.damage > 60 && Math.random() < 0.35) {
          const fx = this.physics.x + Math.sin(this.physics.heading) * 1.6;
          const fz = this.physics.z + Math.cos(this.physics.heading) * 1.6;
          this.particles.emit(fx, this.physics.y + 0.9, fz, 0x334155, 0.9, 2.2);
        }

        const actState = this.activities.update(dt, this.physics, this.world);
        const promptText = stepRes.atGasStation
          ? 'Gas Station: Refilling Nitro & Repairing Chassis...'
          : this.activities.findNearbyPrompt(this.physics);

        this.cameraCtrl.update(dt, this.physics, this.ui.settings.sensitivity);

        this.audio.updateDriving({
          rpmNorm: this.physics.rpmNorm,
          throttle: input.throttle,
          enginePitch: stepRes.stats.spec.enginePitch,
          isElectric: Boolean(stepRes.stats.spec.isElectric),
          driftIntensity: this.physics.driftIntensity,
          nitro: this.physics.nitroActive,
          inVehicle: !this.physics.onFoot,
          speedMph: this.physics.speedMph,
          wantedLevel: this.activities.wantedLevel,
          dt
        });

        this.network.sendLocalState(dt, {
          x: this.physics.x,
          y: this.physics.y,
          z: this.physics.z,
          heading: this.physics.heading,
          vx: this.physics.vx,
          vz: this.physics.vz,
          speedMph: this.physics.speedMph,
          steerAngle: this.physics.steerAngle,
          wheelSpin: this.physics.wheelSpin,
          nitro: this.physics.nitroActive,
          drifting: this.physics.drifting,
          braking: input.brake,
          headlights: this.headlightsOn,
          onFoot: this.physics.onFoot,
          wantedLevel: this.activities.wantedLevel,
          damage: this.physics.damage,
          carId: this.player.activeCarId,
          customization: custom,
          level: this.player.level
        });

        this.ui.updateHUD({
          physics: this.physics,
          worldTime: this.worldTime,
          camLabel: this.cameraCtrl.getMode().label,
          activityState: actState,
          promptText,
          wantedLevel: this.activities.wantedLevel,
          escapeProgress: this.activities.escapeProgress,
          nitroCap: stepRes.stats.nitroCap,
          roomName: this.network.currentRoom?.name,
          playerCount: remotes.length + 1
        });
        this.ui.drawMinimap(this.physics, remotes, this.world, this.activities.getActiveTargetPos());
      } else {
        // Main menu scenic camera flyover
        const t = now * 0.0002;
        this.camera.position.set(Math.cos(t) * 140, 58, Math.sin(t) * 140);
        this.camera.lookAt(0, 8, 0);
      }

      this.particles.update(dt);
      this.composer.render();
    } catch (err) {
      console.error('Frame loop recovered from error:', err);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new ApexHorizonGame();
});
