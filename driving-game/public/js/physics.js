import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { VEHICLE_MAP, CUSTOMIZATION_PARTS, defaultCustomization } from '/shared/catalog.js';
import { getTerrainHeight, isOnRoad, GAS_STATIONS } from './world.js';

/**
 * ============================================================================
 * VEHICLE PHYSICS TUNING CONFIG
 * Edit any value here to tune handling, suspension, grip, speed, and feel.
 * All forces and dimensions are in SI units (meters, kilograms, seconds, N).
 * ============================================================================
 */
export const VEHICLE_PHYSICS_CONFIG = {
  // --- Fixed Simulation Timestep ---
  fixedTimestep: 1 / 60,           // 60Hz physics step independent of monitor FPS
  gravity: -9.81,                  // World downward gravity (m/s^2)

  // --- Chassis Mass, Center of Mass & Damping ---
  mass: 1450,                      // Base vehicle mass in kg (scaled by each car's catalog mass)
  centerOfMassYOffset: 0.14,       // Low center of mass height (m) so cars resist flipping
  linearDamping: 0.001,            // Minimal base drag so fast cars reach 125-200+ MPH cleanly
  angularDamping: 0.60,            // Rotational stability damping
  chassisFriction: 0.20,           // Body scrape friction against walls/obstacles
  chassisRestitution: 0.12,        // Bounciness on hard collisions (0 = dead stop, 1 = elastic)

  // --- 4-Wheel Independent Suspension ---
  wheelRadius: 0.36,               // Base wheel radius (m)
  suspensionRestLength: 0.34,      // Uncompressed spring length (m)
  maxSuspensionTravel: 0.26,       // Max compression/extension travel around rest length (m)
  suspensionStiffness: 48.0,       // Spring firmness (higher = stiffer ride, less bottoming out)
  suspensionDampingCompression: 5.6, // Shock absorber damping when compressing over bumps
  suspensionDampingRelaxation: 6.4,  // Rebound damping when spring extends back down
  maxSuspensionForce: 32000,       // Peak force a single suspension strut can exert (N)

  // --- Tire Grip & Handbrake Drifting ---
  frontFrictionSlip: 3.2,          // Front tire lateral traction (higher = sharper turn-in)
  rearFrictionSlip: 2.9,           // Rear tire lateral traction under normal driving
  sideFrictionStiffness: 1.85,     // Lateral cornering bite multiplier
  handbrakeRearFrictionSlip: 0.58, // Reduced rear grip when holding Space (handbrake) to drift
  handbrakeSideStiffness: 0.35,    // Reduced rear sideways resistance during handbrake slide
  rainGripMultiplier: 0.82,        // Wet-road traction multiplier during rain weather
  offRoadGripMultiplier: 0.80,     // Dirt/grass grip multiplier for non-SUV/Trucks

  // --- Speed-Sensitive Steering ---
  maxSteeringAngle: 0.54,          // Max front wheel lock (radians, ~31 deg) at low speed
  highSpeedSteerMinFactor: 0.24,   // Fraction of maxSteeringAngle retained at high speed
  steerSpeedThresholdMps: 36,      // Speed (m/s, ~80 mph) where steering reaches minimum sharpness
  steerRate: 11.5,                 // How fast front wheels turn toward target steering angle

  // --- Engine, Braking & Nitro Forces ---
  engineForceMultiplier: 1.0,      // Global multiplier for per-car catalog acceleration & top speed
  nitroForceMultiplier: 1.72,      // Engine force boost while holding Shift (Nitro)
  nitroSpeedMultiplier: 1.24,      // Top speed boost while holding Shift (Nitro)
  brakeForce: 115,                 // Regular foot brake impulse per wheel
  handbrakeForce: 145,             // Rear-only locking brake force when holding Space
  reverseForce: 2200               // Reverse drive force per wheel
};

function parseZeroToSixtySec(accelTimeStr, fallbackAccel) {
  if (typeof accelTimeStr === 'string') {
    const match = accelTimeStr.match(/([\d.]+)\s*s/i);
    if (match) {
      const val = parseFloat(match[1]);
      if (Number.isFinite(val) && val > 1.2 && val < 20) return val;
    }
  }
  return Math.max(2.4, Math.min(10, 195 / Math.max(18, fallbackAccel || 28)));
}

export class DrivingPhysics {
  constructor() {
    this.ready = false;
    this.rapierWorld = null;
    this.chassisBody = null;
    this.chassisMainCollider = null;
    this.chassisBallastCollider = null;
    this.vehicleController = null;
    this.trafficBodies = [];
    this.propBodies = [];
    this.pendingConfig = null;
    this.wheelConnectionYs = [0.58, 0.58, 0.58, 0.58];
    this.wheelRadii = [0.36, 0.36, 0.36, 0.36];
    this.wheelStates = [0, 1, 2, 3].map(() => ({
      steer: 0,
      spin: 0,
      suspLength: VEHICLE_PHYSICS_CONFIG.suspensionRestLength,
      connY: 0.58,
      inContact: true
    }));

    this.currentCarId = 'audi-rsq8';
    this.currentCustomization = defaultCustomization('audi-rsq8');
    this.reset(0, -40, 0);
  }

  reset(x = 0, z = -40, heading = 0) {
    this.x = x;
    this.y = getTerrainHeight(x, z);
    this.z = z;
    this.heading = heading;
    this.quaternion = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) };
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.nitroAmount = 100;
    this.nitroActive = false;
    this.damage = 0;
    this.drifting = false;
    this.hardBraking = false;
    this.driftIntensity = 0;
    this.driftChainScore = 0;
    this.driftMultiplier = 1;
    this.driftCooldown = 0;
    this.gear = 1;
    this.rpmNorm = 0.15;
    this.speedMph = 0;
    this.onFoot = false;
    this.parkedCar = { x, y: this.y, z, heading };
    this.collisionImpulse = 0;
    this.accelG = 0;
    this.latG = 0;
    this.prevFwdSpeed = 0;
    this.prevPlanarSpeed = 0;

    if (this.chassisBody) {
      this.syncBodyTransform(this.x, this.y + 0.08, this.z, heading);
    }
  }

  async init(world) {
    await RAPIER.init();
    this.rapierWorld = new RAPIER.World({ x: 0, y: VEHICLE_PHYSICS_CONFIG.gravity, z: 0 });
    this.buildWorldColliders(world);

    const cfg = VEHICLE_PHYSICS_CONFIG;
    this.chassisBody = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(this.x, this.y + 0.12, this.z)
        .setRotation(this.quaternion)
        .setLinearDamping(cfg.linearDamping)
        .setAngularDamping(cfg.angularDamping)
        .setCanSleep(false)
    );

    this.vehicleController = this.rapierWorld.createVehicleController(this.chassisBody);
    this.vehicleController.indexUpAxis = 1;
    this.vehicleController.setIndexForwardAxis = 2;

    const { carId, customization } = this.pendingConfig || {
      carId: this.currentCarId,
      customization: this.currentCustomization
    };
    this.configureVehicle(carId, customization, true);

    this.vehicleController.updateVehicle(cfg.fixedTimestep, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    this.rapierWorld.step();
    this.ready = true;
  }

  buildWorldColliders(world) {
    const rw = this.rapierWorld;

    // 1. Terrain Heightfield (matches world.js PlaneGeometry(1800, 1800, 72, 72))
    const segs = 72;
    const size = 1800;
    const heights = new Float32Array((segs + 1) * (segs + 1));
    for (let col = 0; col <= segs; col++) {
      const vx = -size / 2 + (col / segs) * size;
      for (let row = 0; row <= segs; row++) {
        const vz = -size / 2 + (row / segs) * size;
        heights[col * (segs + 1) + row] = getTerrainHeight(vx, vz);
      }
    }
    rw.createCollider(
      RAPIER.ColliderDesc.heightfield(segs, segs, heights, { x: size, y: 1, z: size })
        .setFriction(1.0)
        .setRestitution(0.05)
    );

    // Flat precision roadbed inside urban/drift bounds
    rw.createCollider(
      RAPIER.ColliderDesc.cuboid(640, 0.08, 430)
        .setTranslation(-20, 0.0, 0)
        .setFriction(1.0)
        .setRestitution(0.02)
    );

    // 2. Perimeter World Boundary Walls
    const WALL = 695;
    const wallSpecs = [
      [0, 15, WALL, 700, 15, 2],
      [0, 15, -WALL, 700, 15, 2],
      [WALL, 15, 0, 2, 15, 700],
      [-WALL, 15, 0, 2, 15, 700]
    ];
    for (const [wx, wy, wz, hx, hy, hz] of wallSpecs) {
      rw.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(wx, wy, wz)
          .setFriction(0.3)
          .setRestitution(0.25)
      );
    }

    // 3. Static Buildings, Pillars & Trees
    for (const box of world.colliders) {
      const hx = Math.max(0.2, (box.maxX - box.minX) / 2);
      const hz = Math.max(0.2, (box.maxZ - box.minZ) / 2);
      const hy = Math.max(1.0, (box.height || 10) / 2);
      const cx = (box.minX + box.maxX) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const cy = getTerrainHeight(cx, cz) + hy;
      rw.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(cx, cy, cz)
          .setFriction(0.35)
          .setRestitution(0.18)
      );
    }

    // 4. Stunt Ramps & Suspension Test Bumps
    if (world.ramps) {
      const euler = new THREE.Euler();
      const quat = new THREE.Quaternion();
      for (const r of world.ramps) {
        euler.set(r.pitch, r.rotY, 0);
        quat.setFromEuler(euler);
        rw.createCollider(
          RAPIER.ColliderDesc.cuboid(r.hw, r.hh, r.hl)
            .setTranslation(r.x, r.y, r.z)
            .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
            .setFriction(1.0)
            .setRestitution(0.05)
        );
      }
    }

    // 5. Dynamic Pushable Props (Traffic Cones)
    this.propBodies = [];
    if (world.dynamicProps) {
      for (const prop of world.dynamicProps) {
        const rb = rw.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(prop.x, prop.y, prop.z)
            .setLinearDamping(0.5)
            .setAngularDamping(0.6)
        );
        rw.createCollider(
          RAPIER.ColliderDesc.cuboid(prop.hw, prop.hh, prop.hd)
            .setMass(prop.mass || 18)
            .setFriction(0.6)
            .setRestitution(0.3),
          rb
        );
        this.propBodies.push({ prop, rb });
      }
    }

    // 6. Kinematic Colliders for AI Traffic
    this.trafficBodies = [];
    for (const car of world.traffic) {
      const rb = rw.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(car.x, 0.72, car.z)
      );
      rw.createCollider(
        RAPIER.ColliderDesc.cuboid(0.95, 0.58, 2.15).setFriction(0.3).setRestitution(0.25),
        rb
      );
      this.trafficBodies.push({ car, rb });
    }
  }

  configureVehicle(carId, customization, initialBuild = false) {
    this.currentCarId = carId || 'apex-hatch';
    this.currentCustomization = customization || defaultCustomization(this.currentCarId);
    if (!this.rapierWorld || !this.chassisBody || !this.vehicleController) {
      this.pendingConfig = { carId: this.currentCarId, customization: this.currentCustomization };
      return;
    }

    const spec = VEHICLE_MAP[this.currentCarId] || VEHICLE_MAP['audi-rsq8'] || VEHICLE_MAP['apex-hatch'];
    const cfg = VEHICLE_PHYSICS_CONFIG;
    const { length, width, height, wheelbase } = spec.dimensions;
    const isOffroader = spec.category === 'SUV' || spec.category === 'Truck' || this.currentCarId.includes('wrangler');
    const isSports = spec.category === 'Sports' || spec.category === 'Sports Car' || this.currentCarId === 'audi-rsq8';

    const wheelRadius = this.currentCarId === 'audi-rsq8' ? 0.39 : isOffroader ? 0.46 : isSports ? 0.34 : cfg.wheelRadius;
    const catMass = spec.mass || (spec.category === 'Truck' ? 2150 : spec.category === 'SUV' ? 1850 : isSports ? 1380 : cfg.mass);

    const bodyHalfW = Math.max(0.75, width * 0.46);
    const bodyHalfH = Math.max(0.24, height * 0.25);
    const bodyHalfL = Math.max(1.75, length * 0.47);
    const bodyCenterY = wheelRadius + bodyHalfH + 0.14;

    // Create colliders once on initialBuild, then update in-place to avoid WASM heap churn/panics
    if (!this.chassisMainCollider || !this.chassisBallastCollider) {
      this.chassisMainCollider = this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.cuboid(bodyHalfW, bodyHalfH, bodyHalfL)
          .setTranslation(0, bodyCenterY, 0)
          .setMass(catMass * 0.14)
          .setFriction(cfg.chassisFriction)
          .setRestitution(cfg.chassisRestitution),
        this.chassisBody
      );

      this.chassisBallastCollider = this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.cuboid(bodyHalfW * 0.78, 0.10, bodyHalfL * 0.78)
          .setTranslation(0, cfg.centerOfMassYOffset, 0)
          .setSensor(true)
          .setMass(catMass * 0.86),
        this.chassisBody
      );
    } else {
      this.chassisMainCollider.setHalfExtents({ x: bodyHalfW, y: bodyHalfH, z: bodyHalfL });
      this.chassisMainCollider.setTranslationWrtParent({ x: 0, y: bodyCenterY, z: 0 });
      this.chassisMainCollider.setMass(catMass * 0.14);

      this.chassisBallastCollider.setHalfExtents({ x: bodyHalfW * 0.78, y: 0.10, z: bodyHalfL * 0.78 });
      this.chassisBallastCollider.setTranslationWrtParent({ x: 0, y: cfg.centerOfMassYOffset, z: 0 });
      this.chassisBallastCollider.setMass(catMass * 0.86);
    }

    // Configure 4 wheels (0: FL, 1: FR, 2: RL, 3: RR)
    const halfTrack = width / 2 + 0.02;
    const zFront = wheelbase / 2;
    const zRear = -wheelbase / 2;
    const restLen = isOffroader ? cfg.suspensionRestLength + 0.06 : cfg.suspensionRestLength;
    const connY = wheelRadius + restLen - 0.08;

    const wheelCoords = [
      [-halfTrack, connY, zFront],
      [halfTrack, connY, zFront],
      [-halfTrack, connY, zRear],
      [halfTrack, connY, zRear]
    ];

    const vc = this.vehicleController;
    const existingCount = vc.numWheels();

    for (let i = 0; i < 4; i++) {
      const [wx, wy, wz] = wheelCoords[i];
      if (initialBuild || existingCount < 4) {
        vc.addWheel({ x: wx, y: wy, z: wz }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, restLen, wheelRadius);
      } else {
        vc.setWheelChassisConnectionPointCs(i, { x: wx, y: wy, z: wz });
        vc.setWheelSuspensionRestLength(i, restLen);
        vc.setWheelRadius(i, wheelRadius);
      }

      const stiffMul = isSports ? 1.15 : isOffroader ? 0.88 : 1.0;
      vc.setWheelSuspensionStiffness(i, cfg.suspensionStiffness * stiffMul);
      vc.setWheelSuspensionCompression(i, cfg.suspensionDampingCompression);
      vc.setWheelSuspensionRelaxation(i, cfg.suspensionDampingRelaxation);
      vc.setWheelMaxSuspensionTravel(i, cfg.maxSuspensionTravel);
      vc.setWheelMaxSuspensionForce(i, cfg.maxSuspensionForce);
      vc.setWheelFrictionSlip(i, i < 2 ? cfg.frontFrictionSlip : cfg.rearFrictionSlip);
      vc.setWheelSideFrictionStiffness(i, cfg.sideFrictionStiffness);

      this.wheelConnectionYs[i] = wy;
      this.wheelRadii[i] = wheelRadius;
      this.wheelStates[i].connY = wy;
      this.wheelStates[i].suspLength = restLen;
    }
  }

  getUpgradedStats(carId, customization) {
    const base = VEHICLE_MAP[carId] || VEHICLE_MAP['apex-hatch'];
    const custom = customization || defaultCustomization(base.id);
    const u = custom.upgrades || {};

    const engineMul = 1 + (u.engine || 0) * CUSTOMIZATION_PARTS.upgrades.engine.bonusPerLevel;
    const turboMul = 1 + (u.turbo || 0) * CUSTOMIZATION_PARTS.upgrades.turbo.bonusPerLevel;
    const tireMul = 1 + (u.tires || 0) * CUSTOMIZATION_PARTS.upgrades.tires.bonusPerLevel;
    const nitroCap = 100 * (1 + (u.nitro || 0) * CUSTOMIZATION_PARTS.upgrades.nitro.bonusPerLevel);
    const armorMul = 1 + (u.armor || 0) * CUSTOMIZATION_PARTS.upgrades.armor.bonusPerLevel;

    const zeroToSixtySec = parseZeroToSixtySec(base.accelTime, base.accel) / turboMul;

    return {
      spec: base,
      topSpeedMs: (base.topSpeedMph * 0.44704) * engineMul,
      zeroToSixtySec,
      accel: base.accel * turboMul,
      handling: base.handling * tireMul,
      driftGrip: base.driftGrip,
      brake: base.brake,
      nitroCap,
      armorMul
    };
  }

  syncBodyTransform(x, y, z, heading) {
    if (!this.chassisBody) return;
    this.chassisBody.setTranslation({ x, y, z }, true);
    this.chassisBody.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  toggleOnFoot() {
    if (!this.onFoot) {
      this.onFoot = true;
      this.parkedCar = { x: this.x, y: this.y, z: this.z, heading: this.heading };
      if (this.chassisBody) {
        this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      const sideX = Math.cos(this.heading) * 2.4;
      const sideZ = -Math.sin(this.heading) * 2.4;
      this.x += sideX;
      this.z += sideZ;
      this.vx = 0;
      this.vz = 0;
      this.speedMph = 0;
      this.nitroActive = false;
      this.drifting = false;
      return { entered: false, message: 'Exited vehicle — walk around with WASD, press E near car to enter.' };
    }

    const dist = Math.hypot(this.x - this.parkedCar.x, this.z - this.parkedCar.z);
    if (dist > 8) {
      return { entered: false, tooFar: true, message: 'Get closer to your vehicle (or press R to summon it).' };
    }
    this.onFoot = false;
    this.x = this.parkedCar.x;
    this.y = this.parkedCar.y;
    this.z = this.parkedCar.z;
    this.heading = this.parkedCar.heading;
    this.syncBodyTransform(this.x, this.y + 0.08, this.z, this.heading);
    return { entered: true, message: 'Entered vehicle.' };
  }

  summonOrRecoverCar() {
    this.onFoot = false;
    this.damage = 0;
    this.nitroAmount = 100;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.y = getTerrainHeight(this.x, this.z);
    this.quaternion = { x: 0, y: Math.sin(this.heading / 2), z: 0, w: Math.cos(this.heading / 2) };
    this.syncBodyTransform(this.x, this.y + 0.14, this.z, this.heading);
    this.parkedCar = { x: this.x, y: this.y, z: this.z, heading: this.heading };
  }

  /**
   * Fixed 60Hz Rapier physics step
   */
  step(dt, input, carId, customization, world, remotePlayers = []) {
    this.collisionImpulse = 0;
    if (carId !== this.currentCarId) {
      this.configureVehicle(carId, customization, false);
    }

    const stats = this.getUpgradedStats(carId, customization);
    const { spec } = stats;

    if (this.onFoot) {
      this.stepOnFoot(dt, input, world);
      return { stats, driftBanked: 0, atGasStation: false, hitSomething: false };
    }

    if (!this.ready || !this.rapierWorld || !this.chassisBody || !this.vehicleController) {
      return { stats, driftBanked: 0, atGasStation: false, hitSomething: false };
    }

    const cfg = VEHICLE_PHYSICS_CONFIG;
    const vc = this.vehicleController;
    const body = this.chassisBody;

    // Sync kinematic traffic positions into Rapier colliders
    const trafficEuler = new THREE.Euler();
    const trafficQuat = new THREE.Quaternion();
    for (const tb of this.trafficBodies) {
      const yaw = tb.car.alongX ? (tb.car.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : tb.car.dir > 0 ? 0 : Math.PI;
      trafficEuler.set(0, yaw, 0);
      trafficQuat.setFromEuler(trafficEuler);
      tb.rb.setNextKinematicTranslation({ x: tb.car.x, y: 0.72, z: tb.car.z });
      tb.rb.setNextKinematicRotation({ x: trafficQuat.x, y: trafficQuat.y, z: trafficQuat.z, w: trafficQuat.w });
    }

    // Current chassis velocity & basis
    const linvel = body.linvel();
    const rot = body.rotation();
    const threeQuat = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const fwdVec = new THREE.Vector3(0, 0, 1).applyQuaternion(threeQuat);
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(threeQuat);
    const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(threeQuat);

    const forwardVel = linvel.x * fwdVec.x + linvel.y * fwdVec.y + linvel.z * fwdVec.z;
    const lateralVel = linvel.x * rightVec.x + linvel.y * rightVec.y + linvel.z * rightVec.z;
    const planarSpeed = Math.hypot(linvel.x, linvel.z);

    // 1. Speed-Sensitive Steering
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const speedRatioSteer = Math.min(1, planarSpeed / cfg.steerSpeedThresholdMps);
    const speedSteerScale = 1 - (1 - cfg.highSpeedSteerMinFactor) * Math.pow(speedRatioSteer, 1.2);
    const maxSteer = cfg.maxSteeringAngle * speedSteerScale;

    let autoCounter = 0;
    if (Math.abs(lateralVel) > 4.0 && forwardVel > 6 && steerInput === 0) {
      autoCounter = Math.max(-0.18, Math.min(0.18, -lateralVel * 0.015));
    }

    const targetSteer = steerInput * maxSteer + autoCounter;
    const steerLerp = Math.min(1, dt * cfg.steerRate * (input.sensitivity || 1));
    this.steerAngle += (targetSteer - this.steerAngle) * steerLerp;

    vc.setWheelSteering(0, this.steerAngle);
    vc.setWheelSteering(1, this.steerAngle);

    // 2. Nitro boost & regeneration
    const canNitro = input.nitro && this.nitroAmount > 2 && input.throttle;
    this.nitroActive = Boolean(canNitro);
    if (this.nitroActive) {
      this.nitroAmount = Math.max(0, this.nitroAmount - 22 * dt);
    } else {
      this.nitroAmount = Math.min(stats.nitroCap, this.nitroAmount + 5.5 * dt);
    }

    // 3. Engine, Brake, Reverse & Handbrake Forces Calibrated to Real Spec 0-60 & Top Speed
    const damageFactor = 1 - Math.min(0.35, (this.damage / 100) * 0.35);
    const inUrbanZone = Math.abs(this.x) < 420 && Math.abs(this.z) < 420;
    const offRoad = !inUrbanZone && !isOnRoad(this.x, this.z);
    const isOffroader = spec.category === 'SUV' || spec.category === 'Truck' || this.currentCarId.includes('wrangler');
    const maxSpd = stats.topSpeedMs * damageFactor * (offRoad && !isOffroader ? 0.90 : 1.0) * (this.nitroActive ? cfg.nitroSpeedMultiplier : 1.0);

    // Compute exact force F = m * a needed to hit 60 MPH (26.8224 m/s) in zeroToSixtySec,
    // compensating for Rapier's per-wheel force sum (2 * totalDriveForce when 0.4+0.4+0.6+0.6 = 2.0)
    const mass = body.mass();
    const targetAccel = (26.8224 / stats.zeroToSixtySec) * 1.16 * damageFactor * cfg.engineForceMultiplier;
    const spdFrac = Math.min(1.05, Math.max(0, forwardVel / Math.max(1, maxSpd)));

    // Strong torque all the way up to 94% of topSpeedMph, then gently govern into maxSpd
    const highEndCurve = spdFrac < 0.94 ? 1.0 : Math.max(0.45, 1.0 - ((spdFrac - 0.94) / 0.08) * 0.55);
    const totalWheelForce = mass * targetAccel * highEndCurve * (this.nitroActive ? cfg.nitroForceMultiplier : 1.0);

    let totalDriveInput = 0;
    let frontBrake = 0;
    let rearBrake = 0;
    this.hardBraking = false;

    if (input.throttle) {
      if (forwardVel < maxSpd) {
        totalDriveInput = totalWheelForce;
      }
    } else if (input.brake) {
      if (forwardVel > 1.8) {
        const brakeScale = stats.brake / 34;
        frontBrake = cfg.brakeForce * brakeScale;
        rearBrake = cfg.brakeForce * brakeScale * 0.85;
        if (planarSpeed > 12) this.hardBraking = true;
      } else if (forwardVel > -maxSpd * 0.38) {
        totalDriveInput = -cfg.reverseForce * (mass / cfg.mass) * 2.0;
      }
    }

    if (input.handbrake) {
      rearBrake = Math.max(rearBrake, cfg.handbrakeForce);
      totalDriveInput *= 0.25;
      if (planarSpeed > 10) this.hardBraking = true;
    }

    // Split totalForce across 4 wheels (sum of weights = 1.0: 0.20 + 0.20 + 0.30 + 0.30)
    vc.setWheelEngineForce(0, totalDriveInput * 0.20);
    vc.setWheelEngineForce(1, totalDriveInput * 0.20);
    vc.setWheelEngineForce(2, totalDriveInput * 0.30);
    vc.setWheelEngineForce(3, totalDriveInput * 0.30);

    vc.setWheelBrake(0, frontBrake);
    vc.setWheelBrake(1, frontBrake);
    vc.setWheelBrake(2, rearBrake);
    vc.setWheelBrake(3, rearBrake);

    // 4. Tire Friction
    const surfGrip = (world.currentWeather === 'rain' ? cfg.rainGripMultiplier : 1.0) *
      (offRoad && !isOffroader ? cfg.offRoadGripMultiplier : 1.0);
    const tireStatsScale = Math.max(0.82, stats.handling / 2.2);

    const frontSlip = cfg.frontFrictionSlip * surfGrip * tireStatsScale;
    const rearSlip = (input.handbrake ? cfg.handbrakeRearFrictionSlip : cfg.rearFrictionSlip) * surfGrip * tireStatsScale;
    const rearSide = (input.handbrake ? cfg.handbrakeSideStiffness : cfg.sideFrictionStiffness) * surfGrip;

    vc.setWheelFrictionSlip(0, frontSlip);
    vc.setWheelFrictionSlip(1, frontSlip);
    vc.setWheelFrictionSlip(2, rearSlip);
    vc.setWheelFrictionSlip(3, rearSlip);
    vc.setWheelSideFrictionStiffness(0, cfg.sideFrictionStiffness * surfGrip);
    vc.setWheelSideFrictionStiffness(1, cfg.sideFrictionStiffness * surfGrip);
    vc.setWheelSideFrictionStiffness(2, rearSide);
    vc.setWheelSideFrictionStiffness(3, rearSide);

    if (input.handbrake && Math.abs(steerInput) > 0 && planarSpeed > 8) {
      body.applyTorqueImpulse({ x: 0, y: steerInput * mass * 0.14, z: 0 }, true);
    }

    // Gentle anti-roll stabilizer if tilted
    if (upVec.y < 0.82) {
      const rightUpCross = new THREE.Vector3().crossVectors(upVec, new THREE.Vector3(0, 1, 0));
      const restore = 2800 * (1 - upVec.y);
      body.applyTorqueImpulse(
        { x: rightUpCross.x * restore * dt, y: 0, z: rightUpCross.z * restore * dt },
        true
      );
    }

    // Smooth top-speed aero limiter
    if (forwardVel > maxSpd) {
      const excess = forwardVel - maxSpd;
      body.applyImpulse(
        { x: -fwdVec.x * excess * mass * 0.35, y: 0, z: -fwdVec.z * excess * mass * 0.35 },
        true
      );
    }

    // 5. Step Rapier Vehicle Controller + 3D Rigid-Body World at Fixed 60Hz
    vc.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    this.rapierWorld.step();

    for (const pb of this.propBodies) {
      const pPos = pb.rb.translation();
      const pRot = pb.rb.rotation();
      pb.prop.mesh.position.set(pPos.x, pPos.y, pPos.z);
      pb.prop.mesh.quaternion.set(pRot.x, pRot.y, pRot.z, pRot.w);
    }

    // 6. Read Back Updated Chassis Pose & Per-Wheel Suspension State
    const pos = body.translation();
    const newRot = body.rotation();
    const newVel = body.linvel();
    const q = new THREE.Quaternion(newRot.x, newRot.y, newRot.z, newRot.w);
    const nFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);

    this.x = pos.x;
    this.y = pos.y;
    this.z = pos.z;
    this.quaternion = { x: newRot.x, y: newRot.y, z: newRot.z, w: newRot.w };
    this.heading = Math.atan2(nFwd.x, nFwd.z);
    this.vx = newVel.x;
    this.vy = newVel.y;
    this.vz = newVel.z;

    for (let i = 0; i < 4; i++) {
      this.wheelStates[i] = {
        steer: vc.wheelSteering(i) ?? 0,
        spin: vc.wheelRotation(i) ?? 0,
        suspLength: vc.wheelSuspensionLength(i) ?? cfg.suspensionRestLength,
        connY: this.wheelConnectionYs[i],
        inContact: vc.wheelIsInContact(i)
      };
    }
    this.wheelSpin = this.wheelStates[2].spin;

    // 7. Collision Detection
    const nextPlanarSpeed = Math.hypot(this.vx, this.vz);
    const nextFwdSpeed = this.vx * nFwd.x + this.vy * nFwd.y + this.vz * nFwd.z;
    const speedDrop = this.prevPlanarSpeed - nextPlanarSpeed;
    let hitSomething = false;
    if (speedDrop > 5.0 && !this.hardBraking) {
      hitSomething = true;
      this.collisionImpulse = speedDrop * 1.4;
      this.damage = Math.min(100, this.damage + (this.collisionImpulse * 0.45) / stats.armorMul);
    }

    const carRadius = spec.dimensions.width * 0.62;
    for (const cop of world.policeUnits) {
      const dx = this.x - cop.x;
      const dz = this.z - cop.z;
      const minD = carRadius + 1.25;
      if (dx * dx + dz * dz < minD * minD) {
        const d = Math.sqrt(dx * dx + dz * dz) || 0.01;
        body.applyImpulse({ x: (dx / d) * mass * 4.5, y: 0, z: (dz / d) * mass * 4.5 }, true);
        if (nextPlanarSpeed > 6) {
          hitSomething = true;
          this.collisionImpulse = Math.max(this.collisionImpulse, nextPlanarSpeed * 0.7);
          this.damage = Math.min(100, this.damage + (nextPlanarSpeed * 0.3) / stats.armorMul);
        }
      }
    }
    for (const remote of remotePlayers) {
      if (remote.onFoot) continue;
      const dx = this.x - remote.x;
      const dz = this.z - remote.z;
      const minD = carRadius + 1.25;
      if (dx * dx + dz * dz < minD * minD) {
        const d = Math.sqrt(dx * dx + dz * dz) || 0.01;
        body.applyImpulse({ x: (dx / d) * mass * 3.5, y: 0, z: (dz / d) * mass * 3.5 }, true);
        this.collisionImpulse = Math.max(this.collisionImpulse, 5);
      }
    }

    const rawAccelG = Math.max(-1.4, Math.min(1.4, (nextFwdSpeed - this.prevFwdSpeed) / Math.max(0.005, dt) / 18));
    const angVel = body.angvel();
    const rawLatG = Math.max(-1.4, Math.min(1.4, (angVel.y * nextFwdSpeed) / 22));
    this.accelG += (rawAccelG - this.accelG) * Math.min(1, dt * 10);
    this.latG += (rawLatG - this.latG) * Math.min(1, dt * 10);
    this.prevFwdSpeed = nextFwdSpeed;
    this.prevPlanarSpeed = nextPlanarSpeed;

    // 8. Speedometer, RPM & 6-Speed Gearbox
    this.speedMph = Math.round(nextPlanarSpeed * 2.23694);
    if (Math.abs(nextFwdSpeed) < 0.7 && !input.throttle && !input.brake) {
      this.gear = 'N';
      this.rpmNorm = 0.14;
    } else if (nextFwdSpeed < -0.5) {
      this.gear = 'R';
      this.rpmNorm = Math.min(0.9, 0.25 + (nextPlanarSpeed / 25) * 0.65);
    } else {
      const gearRatio = Math.min(1, nextPlanarSpeed / stats.topSpeedMs);
      const gearIdx = Math.min(6, Math.max(1, Math.floor(gearRatio * 5.99) + 1));
      this.gear = gearIdx;
      const gearProgress = (gearRatio * 6) % 1;
      this.rpmNorm = Math.min(0.98, 0.28 + gearProgress * 0.68 + (this.nitroActive ? 0.12 : 0));
    }

    // 9. Drift Detection & Scoring
    const slip = Math.abs(lateralVel);
    this.driftIntensity = Math.min(1, slip / 13);
    this.drifting = slip > 3.8 && nextPlanarSpeed > 9 && (this.wheelStates[2].inContact || this.wheelStates[3].inContact);

    let driftBanked = 0;
    if (this.drifting && !hitSomething) {
      this.driftCooldown = 1.6;
      this.driftMultiplier = Math.min(5, this.driftMultiplier + dt * 0.38);
      this.driftChainScore += slip * 12 * this.driftMultiplier * dt;
    } else {
      if (hitSomething && this.driftChainScore > 0) {
        this.driftChainScore = 0;
        this.driftMultiplier = 1;
        this.driftCooldown = 0;
      } else if (this.driftCooldown > 0) {
        this.driftCooldown -= dt;
        if (this.driftCooldown <= 0 && this.driftChainScore > 25) {
          driftBanked = Math.floor(this.driftChainScore);
          this.driftChainScore = 0;
          this.driftMultiplier = 1;
        }
      }
    }

    // 10. Gas Station Auto Repair & Nitro Refill
    let atGasStation = false;
    for (const gs of GAS_STATIONS) {
      if (Math.hypot(this.x - gs.x, this.z - (gs.z + 6)) < 7.5 && nextPlanarSpeed < 12) {
        atGasStation = true;
        this.damage = Math.max(0, this.damage - 38 * dt);
        this.nitroAmount = Math.min(stats.nitroCap, this.nitroAmount + 45 * dt);
      }
    }

    this.parkedCar = { x: this.x, y: this.y, z: this.z, heading: this.heading };
    return { stats, driftBanked, atGasStation, hitSomething };
  }

  stepOnFoot(dt, input, world) {
    const turn = ((input.left ? 1 : 0) - (input.right ? 1 : 0)) * 2.8;
    this.heading += turn * dt;
    const moveDir = (input.throttle ? 1 : 0) - (input.brake ? 1 : 0);
    const walkSpeed = input.nitro ? 11.5 : 6.5;

    this.vx = Math.sin(this.heading) * moveDir * walkSpeed;
    this.vz = Math.cos(this.heading) * moveDir * walkSpeed;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.y = getTerrainHeight(this.x, this.z);
    this.quaternion = { x: 0, y: Math.sin(this.heading / 2), z: 0, w: Math.cos(this.heading / 2) };
    this.speedMph = Math.round(Math.hypot(this.vx, this.vz) * 2.23694);

    for (const box of world.colliders) {
      const cx = Math.max(box.minX, Math.min(this.x, box.maxX));
      const cz = Math.max(box.minZ, Math.min(this.z, box.maxZ));
      const dx = this.x - cx;
      const dz = this.z - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < 0.36) {
        const d = Math.sqrt(dSq) || 0.01;
        this.x += (dx / d) * (0.6 - d);
        this.z += (dz / d) * (0.6 - d);
      }
    }
  }
}
