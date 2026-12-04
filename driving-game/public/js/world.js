import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { WORLD_EVENTS } from '/shared/catalog.js';
import {
  createAsphaltTextures,
  createSidewalkTexture,
  createBuildingFacadeTextures
} from './textures.js';

export const ROAD_COORDS = [-360, -240, -120, 0, 120, 240, 360];
export const GAS_STATIONS = [
  { x: 60, z: -180, name: 'Downtown Fuel & Repair' },
  { x: -180, z: 60, name: 'Westside Service Pad' },
  { x: 300, z: 180, name: 'Highway Pit Stop' }
];

export function getTerrainHeight(x, z) {
  // Keep city, highway, airstrip, and western drift loop level for crisp driving
  const inCityOrDrift = x > -620 && x < 560 && Math.abs(z) < 420;
  if (inCityOrDrift) return 0;

  const distOut = Math.max(
    0,
    x < -620 ? -620 - x : x > 560 ? x - 560 : 0,
    Math.abs(z) > 420 ? Math.abs(z) - 420 : 0
  );
  const wave =
    Math.sin(x * 0.015) * Math.cos(z * 0.015) * 14 +
    Math.sin(x * 0.007 + z * 0.009) * 22;
  return Math.max(0, Math.min(85, distOut * 0.25 + Math.max(0, wave) * Math.min(1, distOut / 80)));
}

export function isOnRoad(x, z) {
  for (const r of ROAD_COORDS) {
    const halfW = Math.abs(r) === 360 ? 12 : 9.5;
    if (Math.abs(x - r) <= halfW && Math.abs(z) <= 372) return true;
    if (Math.abs(z - r) <= halfW && Math.abs(x) <= 372) return true;
  }
  // Drag airstrip
  if (Math.abs(x - 480) <= 13 && z >= -260 && z <= 300) return true;
  // Mountain drift loop
  if (x <= -360 && x >= -600 && Math.abs(z) <= 280) {
    if (Math.abs(x - -480) <= 11 || Math.abs(x - -580) <= 11) return true;
    if (Math.abs(z - -240) <= 11 || Math.abs(z - 260) <= 11) return true;
  }
  return false;
}

export function getZoneName(x, z) {
  if (Math.abs(x - 480) < 55 && Math.abs(z) < 300) return 'Airstrip Dragway';
  if (x < -410) return 'Ridgeway Canyon';
  if (Math.abs(x) > 320 || Math.abs(z) > 320) return 'Perimeter Highway';
  if (Math.abs(x) < 160 && Math.abs(z) < 160) return 'Neon Downtown';
  return 'Metro District';
}

export class GameWorld {
  constructor(scene) {
    this.scene = scene;
    this.colliders = []; // { minX, maxX, minZ, maxZ, height, y? }
    this.ramps = [];     // { x, y, z, w, h, l, slopeAngle }
    this.dynamicProps = []; // { mesh, x, y, z, hw, hh, hd, mass }
    this.traffic = [];
    this.pedestrians = [];
    this.policeUnits = [];
    this.eventMarkers = [];
    this.windowMaterials = [];
    this.lampBulbs = [];
    this.roadMat = null;
    this.rainSystem = null;
    this.rainPositions = null;
    this.currentWeather = 'sunny';
    this.worldTime = 10.5;

    this.setupLighting();
    this.buildGroundAndTerrain();
    this.buildRoadNetwork();
    this.buildCityBuildings();
    this.buildGasStations();
    this.buildCountrysideAndTrees();
    this.buildActivityMarkers();
    this.buildRainParticles();
    this.spawnTraffic(20);
    this.spawnPedestrians(26);
  }

  setupLighting() {
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff7ed, 1.8);
    this.sunLight.position.set(140, 220, 120);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 520;
    const d = 95;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Atmospheric Rayleigh/Mie Sky Dome
    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    this.scene.add(this.sky);
    const skyUniforms = this.sky.material.uniforms;
    skyUniforms['turbidity'].value = 6.5;
    skyUniforms['rayleigh'].value = 2.2;
    skyUniforms['mieCoefficient'].value = 0.005;
    skyUniforms['mieDirectionalG'].value = 0.82;
    this.sunVec = new THREE.Vector3();

    // Starfield dome for night sky
    const starCount = 900;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.85 + 0.12);
      const r = 820;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xe2e8f0, size: 1.8, transparent: true, opacity: 0, fog: false });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.scene.add(this.stars);

    this.scene.background = new THREE.Color(0x60a5fa);
    this.scene.fog = new THREE.FogExp2(0x7dd3fc, 0.0011);
  }

  setShadowsEnabled(enabled) {
    this.sunLight.castShadow = enabled;
  }

  buildGroundAndTerrain() {
    // Base city ground
    const baseGeo = new THREE.PlaneGeometry(1800, 1800, 72, 72);
    baseGeo.rotateX(-Math.PI / 2);
    const pos = baseGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const h = getTerrainHeight(vx, vz);
      pos.setY(i, h);

      // Subtle grass/rock vertex tinting
      if (h > 18) {
        colors[i * 3] = 0.28;
        colors[i * 3 + 1] = 0.31;
        colors[i * 3 + 2] = 0.35;
      } else if (Math.abs(vx) < 390 && Math.abs(vz) < 390) {
        colors[i * 3] = 0.12;
        colors[i * 3 + 1] = 0.16;
        colors[i * 3 + 2] = 0.21;
      } else {
        colors[i * 3] = 0.13;
        colors[i * 3 + 1] = 0.27;
        colors[i * 3 + 2] = 0.17;
      }
    }
    baseGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    baseGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.05
    });
    const ground = new THREE.Mesh(baseGeo, groundMat);
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  buildRoadNetwork() {
    const asphalt = createAsphaltTextures();
    asphalt.map.repeat.set(1, 24);
    asphalt.roughnessMap.repeat.set(1, 24);
    this.roadMat = new THREE.MeshStandardMaterial({
      map: asphalt.map,
      roughnessMap: asphalt.roughnessMap,
      roughness: 0.82,
      metalness: 0.08
    });

    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });

    const addRoad = (x, z, w, l, isHighway = false) => {
      const vertical = l > w;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, l), this.roadMat);
      mesh.position.set(x, 0.04, z);
      mesh.receiveShadow = true;
      this.scene.add(mesh);

      // Center dashes
      const len = vertical ? l : w;
      const count = Math.floor(len / 24);
      const dashGeo = vertical ? new THREE.PlaneGeometry(0.45, 7) : new THREE.PlaneGeometry(7, 0.45);
      for (let i = 0; i < count; i++) {
        const offset = -len / 2 + 12 + i * 24;
        const dash = new THREE.Mesh(dashGeo, isHighway ? whiteMat : stripeMat);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(vertical ? x : x + offset, 0.095, vertical ? z + offset : z);
        this.scene.add(dash);
      }
    };

    for (const coord of ROAD_COORDS) {
      const hw = Math.abs(coord) === 360;
      const width = hw ? 23 : 17;
      addRoad(coord, 0, width, 744, hw);
      addRoad(0, coord, 744, width, hw);
    }

    // Drag airstrip
    addRoad(480, 20, 26, 560, true);
    // Mountain drift roads
    addRoad(-480, 10, 20, 520, false);
    addRoad(-580, 10, 20, 520, false);
    addRoad(-480, -240, 220, 20, false);
    addRoad(-480, 260, 220, 20, false);

    // Downtown parking lot
    const lot = new THREE.Mesh(new THREE.BoxGeometry(72, 0.07, 54), this.roadMat);
    lot.position.set(60, 0.035, -60);
    lot.receiveShadow = true;
    this.scene.add(lot);

    // Physical Stunt Ramps & Suspension Test Bumps (Rapier colliders sync from this.ramps)
    const rampSpecs = [
      { x: 60, z: -55, w: 9, h: 1.8, l: 12, rotY: 0 },       // Parking lot jump
      { x: 480, z: 80, w: 12, h: 2.4, l: 15, rotY: 0 },      // Airstrip launch ramp
      { x: 0, z: 58, w: 15, h: 0.24, l: 2.2, rotY: 0 }       // Downtown suspension speed bump
    ];
    const rampMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.35 });
    const stripeEdgeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

    for (const r of rampSpecs) {
      const slopeAngle = Math.atan2(r.h, r.l);
      const hyp = Math.hypot(r.l, r.h);
      const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(r.w, 0.25, hyp), rampMat);
      const cy = r.h / 2;
      rampMesh.position.set(r.x, cy, r.z);
      rampMesh.rotation.set(-slopeAngle, r.rotY, 0);
      rampMesh.castShadow = true;
      rampMesh.receiveShadow = true;
      this.scene.add(rampMesh);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(r.w + 0.1, 0.08, hyp), stripeEdgeMat);
      trim.position.set(r.x, cy + 0.12, r.z);
      trim.rotation.set(-slopeAngle, r.rotY, 0);
      this.scene.add(trim);

      this.ramps.push({
        x: r.x,
        y: cy,
        z: r.z,
        hw: r.w / 2,
        hh: 0.125,
        hl: hyp / 2,
        pitch: -slopeAngle,
        rotY: r.rotY
      });
    }

    // Dynamic physics cones/barriers in parking lot for Rapier impact testing
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4 });
    for (let i = 0; i < 8; i++) {
      const cx = 42 + i * 5.0;
      const cz = -72;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.85, 10), coneMat);
      cone.position.set(cx, 0.45, cz);
      cone.castShadow = true;
      this.scene.add(cone);
      this.dynamicProps.push({ mesh: cone, x: cx, y: 0.45, z: cz, hw: 0.32, hh: 0.425, hd: 0.32, mass: 18 });
    }
  }

  buildCityBuildings() {
    const neonColors = [0x00e5ff, 0xff2a5f, 0xa855f7, 0xfacc15, 0x10b981];

    const facadeCyan = createBuildingFacadeTextures('cyan');
    const facadeWarm = createBuildingFacadeTextures('warm');
    const facadeViolet = createBuildingFacadeTextures('violet');

    const winMatCyan = new THREE.MeshStandardMaterial({
      map: facadeCyan.map,
      emissiveMap: facadeCyan.emissiveMap,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 0.4,
      roughness: 0.22,
      metalness: 0.65
    });
    const winMatWarm = new THREE.MeshStandardMaterial({
      map: facadeWarm.map,
      emissiveMap: facadeWarm.emissiveMap,
      emissive: new THREE.Color(0xfbbf24),
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.45
    });
    const winMatViolet = new THREE.MeshStandardMaterial({
      map: facadeViolet.map,
      emissiveMap: facadeViolet.emissiveMap,
      emissive: new THREE.Color(0xc084fc),
      emissiveIntensity: 0.38,
      roughness: 0.25,
      metalness: 0.55
    });
    this.windowMaterials.push(winMatCyan, winMatWarm, winMatViolet);

    const sidewalkTex = createSidewalkTexture();
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      roughness: 0.88,
      metalness: 0.05
    });
    const roofCapMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7, metalness: 0.3 });

    const lampPostMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.75, roughness: 0.3 });
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfde047,
      emissiveIntensity: 0.2
    });
    this.lampBulbs.push(bulbMat);

    // City blocks between -360 and 360
    const blockCenters = [-300, -180, -60, 60, 180, 300];
    let seed = 17;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const facades = [winMatCyan, winMatWarm, winMatViolet];

    for (const bx of blockCenters) {
      for (const bz of blockCenters) {
        // Reserve parking lot & gas stations
        if (bx === 60 && bz === -60) continue;
        if (GAS_STATIONS.some((g) => Math.abs(g.x - bx) < 35 && Math.abs(g.z - bz) < 35)) continue;

        // Sidewalk pad with tiled concrete texture
        const pad = new THREE.Mesh(
          new THREE.BoxGeometry(88, 0.16, 88),
          sidewalkMat
        );
        pad.position.set(bx, 0.08, bz);
        pad.receiveShadow = true;
        this.scene.add(pad);

        // 2-3 buildings per block
        const isDowntown = Math.abs(bx) <= 180 && Math.abs(bz) <= 180;
        const count = isDowntown ? 2 : 1;
        for (let b = 0; b < count; b++) {
          const w = 24 + rand() * 18;
          const d = 24 + rand() * 18;
          const h = isDowntown ? 26 + rand() * 62 : 14 + rand() * 24;
          const ox = count === 2 ? (b === 0 ? -20 : 20) : (rand() - 0.5) * 18;
          const oz = (rand() - 0.5) * 20;
          const cx = bx + ox;
          const cz = bz + oz;

          const facadeMat = facades[Math.floor(rand() * facades.length)];
          const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            [facadeMat, facadeMat, roofCapMat, roofCapMat, facadeMat, facadeMat]
          );
          mesh.position.set(cx, h / 2 + 0.16, cz);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          this.scene.add(mesh);

          // Architectural stepped penthouse + neon crown on tall towers
          if (h > 34) {
            const pentH = 3.5 + rand() * 4;
            const pent = new THREE.Mesh(new THREE.BoxGeometry(w * 0.65, pentH, d * 0.65), roofCapMat);
            pent.position.set(cx, h + 0.16 + pentH / 2, cz);
            pent.castShadow = true;
            this.scene.add(pent);

            const neonCol = neonColors[Math.floor(rand() * neonColors.length)];
            const neon = new THREE.Mesh(
              new THREE.BoxGeometry(w + 0.4, 0.55, d + 0.4),
              new THREE.MeshBasicMaterial({ color: neonCol })
            );
            neon.position.set(cx, h + 0.28, cz);
            this.scene.add(neon);
          }

          this.colliders.push({
            minX: cx - w / 2,
            maxX: cx + w / 2,
            minZ: cz - d / 2,
            maxZ: cz + d / 2,
            height: h
          });
        }

        // Streetlamp at block corner
        const lx = bx - 41;
        const lz = bz - 41;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 7, 6), lampPostMat);
        pole.position.set(lx, 3.5, lz);
        this.scene.add(pole);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), bulbMat);
        bulb.position.set(lx, 7.1, lz);
        this.scene.add(bulb);
      }
    }
  }

  buildGasStations() {
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.5 });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const padMat = new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.35 });

    for (const gs of GAS_STATIONS) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(22, 1.2, 16), canopyMat);
      roof.position.set(gs.x, 6.2, gs.z);
      roof.castShadow = true;
      this.scene.add(roof);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.35, 16.4), trimMat);
      trim.position.set(gs.x, 6.2, gs.z);
      this.scene.add(trim);

      for (const px of [-8, 8]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6, 1.1), canopyMat);
        pillar.position.set(gs.x + px, 3, gs.z);
        this.scene.add(pillar);
        this.colliders.push({
          minX: gs.x + px - 0.6,
          maxX: gs.x + px + 0.6,
          minZ: gs.z - 0.6,
          maxZ: gs.z + 0.6,
          height: 6
        });
      }

      const pad = new THREE.Mesh(new THREE.RingGeometry(4.5, 6.2, 28), padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(gs.x, 0.14, gs.z + 6);
      this.scene.add(pad);
    }
  }

  buildCountrysideAndTrees() {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });

    for (let i = 0; i < 110; i++) {
      const angle = (i * 2.39996) % (Math.PI * 2);
      const radius = 430 + (i % 7) * 52;
      const tx = Math.cos(angle) * radius;
      const tz = Math.sin(angle) * radius;
      if (isOnRoad(tx, tz)) continue;
      const ty = getTerrainHeight(tx, tz);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 3.5, 6), trunkMat);
      trunk.position.set(tx, ty + 1.75, tz);
      this.scene.add(trunk);

      const crown = new THREE.Mesh(new THREE.ConeGeometry(3.2, 8.5, 7), leafMat);
      crown.position.set(tx, ty + 7, tz);
      crown.castShadow = true;
      this.scene.add(crown);

      this.colliders.push({
        minX: tx - 0.9,
        maxX: tx + 0.9,
        minZ: tz - 0.9,
        maxZ: tz + 0.9,
        height: 9
      });
    }
  }

  buildActivityMarkers() {
    for (const ev of WORLD_EVENTS) {
      const color = new THREE.Color(ev.color);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(5.2, 6.5, 32),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(ev.start.x, 0.18, ev.start.z);
      this.scene.add(ring);

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 1.4, 24, 16, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
      );
      beam.position.set(ev.start.x, 12, ev.start.z);
      this.scene.add(beam);

      this.eventMarkers.push({ event: ev, ring, beam });
    }
  }

  buildRainParticles() {
    const count = 900;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 90;
      positions[i * 3 + 1] = Math.random() * 45;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xbae6fd,
      size: 0.45,
      transparent: true,
      opacity: 0.65
    });
    this.rainSystem = new THREE.Points(geo, mat);
    this.rainSystem.visible = false;
    this.rainPositions = positions;
    this.scene.add(this.rainSystem);
  }

  createSimpleCarMesh(colorHex, isPolice = false) {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: colorHex,
      roughness: 0.25,
      metalness: 0.55,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.62, 4.35), bodyMat);
    body.position.y = 0.64;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.62, 0.52, 2.05),
      new THREE.MeshPhysicalMaterial({
        color: isPolice ? 0xf8fafc : 0x0f172a,
        roughness: 0.08,
        metalness: 0.85,
        clearcoat: 1.0
      })
    );
    cabin.position.set(0, 1.18, -0.15);
    cabin.castShadow = true;
    group.add(cabin);

    // Headlights & Taillights (glow with HDR bloom)
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const tlMat = new THREE.MeshBasicMaterial({ color: 0xff2a4a });
    for (const sx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.06), hlMat);
      hl.position.set(sx, 0.68, 2.18);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.06), tlMat);
      tl.position.set(sx, 0.68, -2.18);
      group.add(hl, tl);
    }

    const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    for (const [wx, wz] of [
      [-0.98, 1.35],
      [0.98, 1.35],
      [-0.98, -1.35],
      [0.98, -1.35]
    ]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, 0.36, wz);
      group.add(w);
    }

    if (isPolice) {
      const redBar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.28), new THREE.MeshBasicMaterial({ color: 0xff1e42 }));
      redBar.position.set(-0.35, 1.52, -0.1);
      const blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.28), new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
      blueBar.position.set(0.35, 1.52, -0.1);
      group.add(redBar, blueBar);
      group.userData.sirenLights = { redBar, blueBar };
    }
    return group;
  }

  spawnTraffic(count) {
    const colors = [0x94a3b8, 0x3b82f6, 0xe11d48, 0xf59e0b, 0x10b981, 0xe2e8f0];
    for (let i = 0; i < count; i++) {
      const alongX = i % 2 === 0;
      const road = ROAD_COORDS[i % ROAD_COORDS.length];
      const dir = i % 4 < 2 ? 1 : -1;
      const laneOffset = dir * 4.2;
      const x = alongX ? (Math.random() - 0.5) * 640 : road - laneOffset;
      const z = alongX ? road + laneOffset : (Math.random() - 0.5) * 640;
      const mesh = this.createSimpleCarMesh(colors[i % colors.length], false);
      mesh.position.set(x, 0, z);
      mesh.rotation.y = alongX ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : dir > 0 ? 0 : Math.PI;
      this.scene.add(mesh);

      this.traffic.push({
        mesh,
        alongX,
        dir,
        speed: 14 + (i % 5) * 2.5,
        x,
        z
      });
    }
  }

  spawnPedestrians(count) {
    const shirtColors = [0xf43f5e, 0x38bdf8, 0xfacc15, 0xa855f7, 0x34d399, 0xf97316];
    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      const torso = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.72, 0.28),
        new THREE.MeshStandardMaterial({ color: shirtColors[i % shirtColors.length] })
      );
      torso.position.y = 1.1;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xf1c27d })
      );
      head.position.y = 1.66;
      const legs = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.72, 0.24),
        new THREE.MeshStandardMaterial({ color: 0x1e293b })
      );
      legs.position.y = 0.36;
      group.add(torso, head, legs);

      const bx = ((i % 6) - 2.5) * 120;
      const bz = (Math.floor(i / 6) - 2) * 120;
      const side = i % 2 === 0 ? 1 : -1;
      const px = bx + side * 42;
      const pz = bz + (Math.random() - 0.5) * 70;
      group.position.set(px, 0.16, pz);
      this.scene.add(group);

      this.pedestrians.push({
        mesh: group,
        centerX: bx,
        centerZ: bz,
        axis: i % 2,
        dir: 1,
        speed: 2.2 + Math.random() * 1.1,
        phase: Math.random() * 6
      });
    }
  }

  syncPoliceCount(wantedLevel, playerPos) {
    const desired = wantedLevel > 0 ? Math.min(4, wantedLevel + 1) : 0;
    while (this.policeUnits.length < desired) {
      const angle = Math.random() * Math.PI * 2;
      const sx = Math.max(-360, Math.min(360, playerPos.x + Math.cos(angle) * 75));
      const sz = Math.max(-360, Math.min(360, playerPos.z + Math.sin(angle) * 75));
      const mesh = this.createSimpleCarMesh(0x0f172a, true);
      mesh.position.set(sx, 0, sz);
      this.scene.add(mesh);
      this.policeUnits.push({
        mesh,
        x: sx,
        z: sz,
        heading: 0,
        speed: 26 + wantedLevel * 4,
        flashT: 0
      });
    }
    while (this.policeUnits.length > desired) {
      const unit = this.policeUnits.pop();
      this.scene.remove(unit.mesh);
    }
  }

  update(dt, worldTime, weather, playerPos, wantedLevel) {
    this.worldTime = worldTime;
    this.currentWeather = weather;

    // Day/Night sky + lighting interpolation
    const dayPhase = Math.sin(((worldTime - 6) / 24) * Math.PI * 2); // +1 noon, -1 midnight
    const dayFactor = Math.max(0, Math.min(1, (dayPhase + 0.25) / 1.25));

    const sunAngle = ((worldTime - 6) / 24) * Math.PI * 2;
    this.sunLight.position.set(
      playerPos.x + Math.cos(sunAngle) * 180,
      Math.max(18, Math.sin(sunAngle) * 220),
      playerPos.z + 90
    );
    this.sunLight.target.position.set(playerPos.x, 0, playerPos.z);

    const nightSky = new THREE.Color(0x050914);
    const daySky = new THREE.Color(weather === 'rain' ? 0x334155 : weather === 'fog' ? 0x64748b : 0x7dd3fc);
    const duskSky = new THREE.Color(0xfb923c);
    const sky = nightSky.clone().lerp(daySky, dayFactor);
    if (dayFactor > 0.08 && dayFactor < 0.35 && weather === 'sunny') {
      sky.lerp(duskSky, 0.45);
    }
    this.scene.background.copy(sky);
    this.scene.fog.color.copy(sky);

    // Update atmospheric Sky dome sun position & visibility
    if (this.sky) {
      const sunElevDeg = Math.sin(sunAngle) * 68;
      const phi = THREE.MathUtils.degToRad(90 - Math.max(-8, sunElevDeg));
      const theta = THREE.MathUtils.degToRad(180 + Math.cos(sunAngle) * 45);
      this.sunVec.setFromSphericalCoords(1, phi, theta);
      this.sky.material.uniforms['sunPosition'].value.copy(this.sunVec);
      this.sky.visible = weather === 'sunny' && dayFactor > 0.06;
    }
    if (this.starMat) {
      this.starMat.opacity = weather === 'sunny' ? Math.max(0, (0.35 - dayFactor) * 2.5) : 0;
    }

    const fogDensity = weather === 'fog' ? 0.0085 : weather === 'rain' ? 0.0028 : 0.00095;
    this.scene.fog.density += (fogDensity - this.scene.fog.density) * Math.min(1, dt * 2);

    this.sunLight.intensity = 0.25 + dayFactor * (weather === 'sunny' ? 1.85 : 0.7);
    this.hemiLight.intensity = 0.35 + dayFactor * 0.72;
    this.scene.environmentIntensity = 0.45 + dayFactor * 0.45;

    const nightGlow = 1 - dayFactor;
    for (const m of this.windowMaterials) {
      m.emissiveIntensity = 0.12 + nightGlow * 1.45;
    }
    for (const b of this.lampBulbs) {
      b.emissiveIntensity = 0.15 + nightGlow * 2.1;
    }

    if (this.roadMat) {
      this.roadMat.roughness = weather === 'rain' ? 0.16 : 0.82;
      this.roadMat.metalness = weather === 'rain' ? 0.35 : 0.08;
    }

    // Rain particle movement around player
    this.rainSystem.visible = weather === 'rain';
    if (weather === 'rain') {
      this.rainSystem.position.set(playerPos.x, 0, playerPos.z);
      const arr = this.rainPositions;
      for (let i = 1; i < arr.length; i += 3) {
        arr[i] -= 42 * dt;
        if (arr[i] < 0) arr[i] = 44;
      }
      this.rainSystem.geometry.attributes.position.needsUpdate = true;
    }

    // Rotate activity portal beams
    for (const m of this.eventMarkers) {
      m.ring.rotation.z += dt * 0.9;
    }

    // Traffic simulation
    for (const car of this.traffic) {
      const dx = car.x - playerPos.x;
      const dz = car.z - playerPos.z;
      const nearPlayer = dx * dx + dz * dz < 64;
      const spd = nearPlayer ? 0 : car.speed;

      if (car.alongX) {
        car.x += car.dir * spd * dt;
        if (car.x > 370) car.x = -370;
        if (car.x < -370) car.x = 370;
      } else {
        car.z += car.dir * spd * dt;
        if (car.z > 370) car.z = -370;
        if (car.z < -370) car.z = 370;
      }
      car.mesh.position.set(car.x, 0, car.z);
    }

    // Pedestrian simulation
    for (const p of this.pedestrians) {
      p.phase += dt * 6;
      if (p.axis === 0) {
        p.mesh.position.z += p.dir * p.speed * dt;
        if (Math.abs(p.mesh.position.z - p.centerZ) > 38) p.dir *= -1;
      } else {
        p.mesh.position.x += p.dir * p.speed * dt;
        if (Math.abs(p.mesh.position.x - p.centerX) > 38) p.dir *= -1;
      }
      p.mesh.position.y = 0.16 + Math.abs(Math.sin(p.phase)) * 0.08;
    }

    // Police AI
    this.syncPoliceCount(wantedLevel, playerPos);
    for (const cop of this.policeUnits) {
      const tx = playerPos.x - cop.x;
      const tz = playerPos.z - cop.z;
      const dist = Math.hypot(tx, tz) || 1;
      const targetAngle = Math.atan2(tx, tz);
      cop.heading = targetAngle;

      if (dist > 6.5) {
        const moveSpd = Math.min(cop.speed, 16 + wantedLevel * 5 + (dist > 45 ? 12 : 0));
        cop.x += (tx / dist) * moveSpd * dt;
        cop.z += (tz / dist) * moveSpd * dt;
      }
      cop.mesh.position.set(cop.x, getTerrainHeight(cop.x, cop.z), cop.z);
      cop.mesh.rotation.y = cop.heading;

      cop.flashT += dt * 10;
      const sLights = cop.mesh.userData.sirenLights;
      if (sLights) {
        const flip = Math.sin(cop.flashT) > 0;
        sLights.redBar.visible = flip;
        sLights.blueBar.visible = !flip;
      }
    }
  }
}

