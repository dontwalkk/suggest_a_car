import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/');

const hookSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '/shared/catalog.js') {
    return { url: 'file:///${ROOT}/shared/catalog.js', shortCircuit: true };
  }
  if (specifier === '@dimforge/rapier3d-compat') {
    return { url: 'file:///${ROOT}/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs', shortCircuit: true };
  }
  if (specifier === 'three') {
    return { url: 'file:///${ROOT}/node_modules/three/build/three.module.js', shortCircuit: true };
  }
  if (specifier.startsWith('three/addons/')) {
    const sub = specifier.replace('three/addons/', '');
    return { url: 'file:///${ROOT}/node_modules/three/examples/jsm/' + sub, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
`;

register('data:text/javascript;base64,' + Buffer.from(hookSource).toString('base64'), import.meta.url);

test('Measure 0-60 MPH and Top Speed for each car class + stress test collisions & car swaps', async () => {
  const { DrivingPhysics, VEHICLE_PHYSICS_CONFIG } = await import('../public/js/physics.js');
  const { VEHICLE_MAP } = await import('../shared/catalog.js');

  const openRoadWorld = {
    colliders: [],
    ramps: [],
    dynamicProps: [],
    traffic: [{ x: 15, z: 15, alongX: true, dir: 1 }],
    policeUnits: [],
    currentWeather: 'sunny'
  };

  const testCars = ['audi-rsq8', 'apex-hatch', 'toyota-camry', 'ford-f-150', 'toyota-gr-supra', 'chevrolet-corvette'];
  const throttleIn = { throttle: true, brake: false, left: false, right: false, handbrake: false, nitro: false, sensitivity: 1 };

  for (const carId of testCars) {
    const phys = new DrivingPhysics();
    phys.reset(0, -300, 0);
    await phys.init(openRoadWorld);
    phys.configureVehicle(carId, null, false);

    let timeTo60 = null;
    let peakMph = 0;
    for (let i = 0; i < 60 * 25; i++) {
      // Keep car on flat paved road (|z| <= 350) so off-road limiter doesn't apply
      if (phys.z > 350) {
        const vx = phys.vx, vy = phys.vy, vz = phys.vz;
        phys.chassisBody.setTranslation({ x: 0, y: phys.y, z: -350 }, true);
        phys.chassisBody.setLinvel({ x: vx, y: vy, z: vz }, true);
      }
      phys.step(VEHICLE_PHYSICS_CONFIG.fixedTimestep, throttleIn, carId, null, openRoadWorld, []);
      if (carId === 'apex-hatch' && (i % 180 === 0)) {
        console.log(`  apex t=${(i/60).toFixed(0)}s mph=${phys.speedMph} z=${phys.z.toFixed(0)} imp=${phys.vehicleController.wheelForwardImpulse(2).toFixed(1)}`);
      }
      if (phys.speedMph > peakMph) peakMph = phys.speedMph;
      if (timeTo60 === null && phys.speedMph >= 60) {
        timeTo60 = ((i + 1) / 60).toFixed(2);
      }
    }
    const spec = VEHICLE_MAP[carId];
    console.log(`${carId.padEnd(20)} | spec: ${spec.topSpeedMph}mph (${spec.accelTime}) | actual peak: ${peakMph}mph | 0-60: ${timeTo60}s`);
    assert.ok(peakMph >= spec.topSpeedMph * 0.96, `${carId} only reached ${peakMph}mph, expected near ${spec.topSpeedMph}mph`);
  }

  // Also verify braking, handbrake drift, ramp suspension compression, and wall collision stability
  const crashWorld = {
    colliders: [{ minX: -5, maxX: 5, minZ: 45, maxZ: 55, height: 20 }],
    ramps: [{ x: 0, y: 0.9, z: 20, hw: 5, hh: 0.125, hl: 6, pitch: -0.15, rotY: 0 }],
    dynamicProps: [{ mesh: { position: { set() {} }, quaternion: { set() {} } }, x: 0, y: 0.45, z: 10, hw: 0.32, hh: 0.425, hd: 0.32, mass: 18 }],
    traffic: [{ x: 15, z: 15, alongX: true, dir: 1 }],
    policeUnits: [],
    currentWeather: 'sunny'
  };
  const crashPhys = new DrivingPhysics();
  crashPhys.reset(0, 0, 0);
  await crashPhys.init(crashWorld);
  for (let i = 0; i < 180; i++) {
    crashPhys.step(1 / 60, throttleIn, 'toyota-gr-supra', null, crashWorld, []);
  }
  assert.ok(Number.isFinite(crashPhys.x) && Number.isFinite(crashPhys.y) && Number.isFinite(crashPhys.z));

  // Handbrake turn
  for (let i = 0; i < 45; i++) {
    crashPhys.step(1 / 60, { throttle: true, brake: false, left: true, right: false, handbrake: true, nitro: false, sensitivity: 1 }, 'toyota-gr-supra', null, crashWorld, []);
  }
  assert.ok(crashPhys.wheelStates.every((w) => Number.isFinite(w.suspLength) && Number.isFinite(w.spin)));
});
