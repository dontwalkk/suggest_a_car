import * as THREE from 'three';
import { getTerrainHeight } from './world.js';

export const CAMERA_MODES = [
  { id: 'chase', label: 'CHASE CAM [C]' },
  { id: 'hood', label: 'HOOD CAM [C]' },
  { id: 'cockpit', label: 'COCKPIT CAM [C]' },
  { id: 'cinematic', label: 'CINEMATIC [C]' }
];

export class CameraController {
  constructor(camera) {
    this.camera = camera;
    this.modeIndex = 0;
    this.currentPos = new THREE.Vector3(0, 6, -52);
    this.currentLook = new THREE.Vector3(0, 1, -40);
    this.camVel = new THREE.Vector3();
    this.lookVel = new THREE.Vector3();
    this.cinematicAngle = 0;
    this.shake = 0;
    this.rollAngle = 0;
    this.chaseYaw = 0;
    this.chaseDist = 7.2;

    // Optional mouse-drag orbit around the car
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.orbitIdleTime = 10;
    this.isDragging = false;
    this.bindMouseOrbit();
  }

  bindMouseOrbit() {
    let lastX = 0;
    let lastY = 0;
    window.addEventListener('pointerdown', (e) => {
      if (e.target?.tagName === 'CANVAS') {
        this.isDragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
      }
    });
    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.orbitYaw -= dx * 0.0055;
      this.orbitPitch = Math.max(-0.25, Math.min(0.65, this.orbitPitch + dy * 0.0045));
      this.orbitIdleTime = 0;
    });
  }

  cycleMode() {
    this.modeIndex = (this.modeIndex + 1) % CAMERA_MODES.length;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    return CAMERA_MODES[this.modeIndex];
  }

  getMode() {
    return CAMERA_MODES[this.modeIndex];
  }

  addShake(amount) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  // Shortest-angle interpolation helper
  lerpAngle(current, target, alpha) {
    let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * alpha;
  }

  update(dt, physics, sensitivity = 1) {
    const mode = CAMERA_MODES[this.modeIndex].id;
    const fwdX = Math.sin(physics.heading);
    const fwdZ = Math.cos(physics.heading);
    const rightX = Math.cos(physics.heading);
    const rightZ = -Math.sin(physics.heading);

    // Auto-recenter mouse orbit when driving after 1.5s of no mouse input
    this.orbitIdleTime += dt;
    if (!this.isDragging && this.orbitIdleTime > 1.5 && physics.speedMph > 6) {
      this.orbitYaw += (0 - this.orbitYaw) * Math.min(1, dt * 3.5);
      this.orbitPitch += (0 - this.orbitPitch) * Math.min(1, dt * 3.5);
    }

    // Speed + Nitro reactive FOV
    const targetFov =
      mode === 'cinematic'
        ? 54
        : mode === 'hood' || mode === 'cockpit'
        ? 68 + Math.min(14, physics.speedMph * 0.07) + (physics.nitroActive ? 7 : 0)
        : 62 + Math.min(20, physics.speedMph * 0.10) + (physics.nitroActive ? 9 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 7.5);
    this.camera.updateProjectionMatrix();

    let desiredPos;
    let desiredLook;
    let targetRoll = 0;

    if (physics.onFoot) {
      const yaw = physics.heading + this.orbitYaw;
      const ox = Math.sin(yaw);
      const oz = Math.cos(yaw);
      desiredPos = new THREE.Vector3(
        physics.x - ox * 4.5,
        physics.y + 2.5 + this.orbitPitch * 2.5,
        physics.z - oz * 4.5
      );
      desiredLook = new THREE.Vector3(physics.x + ox * 5, physics.y + 1.5, physics.z + oz * 5);
    } else if (mode === 'chase') {
      // Blend chase angle toward velocity vector at speed / during drifts
      const speed = Math.hypot(physics.vx, physics.vz);
      const velAngle = speed > 4 ? Math.atan2(physics.vx, physics.vz) : physics.heading;
      const forwardDot = (physics.vx * fwdX + physics.vz * fwdZ) / Math.max(1, speed);
      // Only track velocity forward; if reversing, keep behind car or gently follow
      const velBlend = forwardDot > 0.1 ? Math.min(0.55, speed / 35) : 0;
      const targetChaseYaw = this.lerpAngle(physics.heading, velAngle, velBlend) + this.orbitYaw;
      this.chaseYaw = this.lerpAngle(this.chaseYaw, targetChaseYaw, Math.min(1, dt * 7.5 * sensitivity));

      // Dynamic pull-back on acceleration/nitro, push-in on braking
      const accelOffset = Math.max(-0.7, Math.min(1.3, (physics.accelG || 0) * 0.75)) + (physics.nitroActive ? 0.9 : 0);
      const targetDist = 6.9 + Math.min(2.1, physics.speedMph * 0.013) + accelOffset;
      this.chaseDist += (targetDist - this.chaseDist) * Math.min(1, dt * 6);

      const camDirX = Math.sin(this.chaseYaw);
      const camDirZ = Math.cos(this.chaseYaw);
      const camHeight = 2.85 + Math.min(0.65, physics.speedMph * 0.004) + this.orbitPitch * 3.5;

      desiredPos = new THREE.Vector3(
        physics.x - camDirX * this.chaseDist,
        physics.y + camHeight,
        physics.z - camDirZ * this.chaseDist
      );

      // Look slightly ahead of the car along blended direction
      const lookAhead = 7.5 + Math.min(6, physics.speedMph * 0.04);
      desiredLook = new THREE.Vector3(
        physics.x + camDirX * lookAhead,
        physics.y + 1.15 - (physics.bodyPitch || 0) * 2.5,
        physics.z + camDirZ * lookAhead
      );

      // Subtle camera bank/roll into corners & drifts
      targetRoll = Math.max(-0.045, Math.min(0.045, -(physics.latG || 0) * 0.032));
    } else if (mode === 'hood') {
      const pitchOffset = (physics.bodyPitch || 0) + (physics.terrainPitch || 0);
      desiredPos = new THREE.Vector3(
        physics.x + fwdX * 0.72,
        physics.y + 1.36 + (physics.suspHeave || 0) * 0.5,
        physics.z + fwdZ * 0.72
      );
      desiredLook = new THREE.Vector3(
        physics.x + fwdX * 26,
        physics.y + 1.15 - Math.sin(pitchOffset) * 14,
        physics.z + fwdZ * 26
      );
      targetRoll = Math.max(-0.04, Math.min(0.04, (physics.bodyRoll || 0) * 0.6));
    } else if (mode === 'cockpit') {
      const pitchOffset = (physics.bodyPitch || 0) + (physics.terrainPitch || 0);
      desiredPos = new THREE.Vector3(
        physics.x - fwdX * 0.14 - rightX * 0.34,
        physics.y + 1.18 + (physics.suspHeave || 0) * 0.5,
        physics.z - fwdZ * 0.14 - rightZ * 0.34
      );
      desiredLook = new THREE.Vector3(
        physics.x + fwdX * 22 + rightX * physics.steerAngle * 3.5,
        physics.y + 1.12 - Math.sin(pitchOffset) * 12,
        physics.z + fwdZ * 22 + rightZ * physics.steerAngle * 3.5
      );
      targetRoll = Math.max(-0.05, Math.min(0.05, (physics.bodyRoll || 0) * 0.8));
    } else {
      // Cinematic orbit
      this.cinematicAngle += dt * 0.38;
      desiredPos = new THREE.Vector3(
        physics.x + Math.cos(this.cinematicAngle) * 10.5,
        physics.y + 3.8 + Math.sin(this.cinematicAngle * 0.5) * 1.1,
        physics.z + Math.sin(this.cinematicAngle) * 10.5
      );
      desiredLook = new THREE.Vector3(physics.x, physics.y + 1.0, physics.z);
    }

    // Prevent camera from clipping below terrain
    const minGroundY = getTerrainHeight(desiredPos.x, desiredPos.z) + 1.05;
    if (desiredPos.y < minGroundY) desiredPos.y = minGroundY;

    // Smooth critically-damped follow for chase/cinematic, crisp lock for hood/cockpit
    if (mode === 'hood' || mode === 'cockpit') {
      this.currentPos.copy(desiredPos);
      this.currentLook.lerp(desiredLook, Math.min(1, dt * 28));
    } else {
      const posSmooth = 1 - Math.exp(-11.5 * sensitivity * dt);
      const lookSmooth = 1 - Math.exp(-16.0 * dt);
      this.currentPos.lerp(desiredPos, posSmooth);
      this.currentLook.lerp(desiredLook, lookSmooth);
    }

    this.rollAngle += (targetRoll - this.rollAngle) * Math.min(1, dt * 8);

    // Subtle high-speed vibration + nitro/collision shake
    const speedVib = physics.speedMph > 95 ? ((physics.speedMph - 95) / 140) * 0.035 : 0;
    const nitroVib = physics.nitroActive ? 0.045 : 0;
    const totalShake = this.shake + speedVib + nitroVib;

    if (this.shake > 0.005) {
      this.shake = Math.max(0, this.shake - dt * 3.4);
    }

    if (totalShake > 0.005) {
      this.camera.position.set(
        this.currentPos.x + (Math.random() - 0.5) * totalShake,
        this.currentPos.y + (Math.random() - 0.5) * totalShake * 0.6,
        this.currentPos.z + (Math.random() - 0.5) * totalShake
      );
    } else {
      this.camera.position.copy(this.currentPos);
    }

    this.camera.lookAt(this.currentLook);
    if (Math.abs(this.rollAngle) > 0.0005) {
      this.camera.rotateZ(this.rollAngle);
    }
  }
}
